const express = require("express");
const mongoose = require("mongoose");
const multer = require("multer");
const multerS3 = require("multer-s3");
const router = express.Router();
const { withAuditTransaction, recordAudit, fileReference } = require("../services/auditLog");
const Application = require("../models/Application");
const { getActiveCycle, selectCycle } = require("../config/cycleConfig");
const { summaryPipeline } = require("../services/applicationSummary");
const path = require("path");
const { applicationSubmissionLimiter, generalApiLimiter } = require("../middleware/rateLimiter");
const { requireApplicationEditPermission, requireStatusChangePermission, requireCommentPermission, requireDeleteCommentPermission, requireAdminAuth, requireSuperAdmin, getVerifiedEmail } = require("../middleware/adminPermissions");
const { verifyFirebaseOwner } = require("../middleware/firebaseAuth");
const { requireFileAccess } = require("../middleware/fileAccess");
const { s3Client, S3_CONFIG, getFileTypeAndPath, getFileUrl, isS3Configured, getSignedUrl } = require("../config/s3Config");
const { decodeUploadName, safeFileName, uploadMetadata } = require("../utils/uploadFilename");
const { extensionOf, resolveFamily, isFamilyAllowedForField, fieldRejectionMessage } = require("../utils/fileSignature");
const { withSignatureCheck, uploadRejected } = require("../utils/signatureStorage");
const { createLocalFileUrl, serveLocalFile } = require("../services/localFiles");
const { scopeApplicationRead, requireApplicationExport } = require("../middleware/applicationAccess");
const { loadSettings } = require("../services/portalSettings");
router.use(loadSettings);
const { normalizePhone } = require("../utils/phone");
const { applicantSchedule } = require("../services/interviewSchedule");
const { parseCaseNightPreferences } = require("../utils/caseNightPreferences");
const { toApplicantView } = require("../utils/applicantView");
const { EDITABLE_STATUS_FILTER, isEditableStatus, isDeadlinePassed } = require("../utils/applicationStatus");
const { csvCell } = require("../utils/csv");
const { emailService } = require("../config/emailConfig");

const LOCKED_APPLICATION_ERROR = "❌ Your application can't be edited after a decision has been made.";
const DEADLINE_LOCKED_ERROR = "❌ The application deadline has passed, so it can no longer be edited.";
const INVALID_PHONE_ERROR = "❌ Please enter a valid phone number (10-digit US number, or international starting with +).";
const DUPLICATE_APPLICATION_ERROR = "❌ You've already submitted an application. Use View My Application to edit it.";

/* =========================
   NEW: date helpers + no-cache
   ========================= */
function parseMaybeDate(val) {
  // Accept ISO strings, numbers (timestamps), or Date
  if (!val) return null;
  if (val instanceof Date) return val;
  if (typeof val === "number") return new Date(val);
  const d = new Date(val);
  return isNaN(d.getTime()) ? null : d;
}
// Lock inputs for applicant edits: the application deadline from portal settings. Like the
// window routes, the deadline only applies while window enforcement (isActive) is on.
const lockOptions = (req) => ({
  deadline: req.portalSettings.window.isActive ? parseMaybeDate(req.portalSettings.window.applicationDeadline) : null,
  now: nowUtc()
});
function nowUtc() {
  return new Date(); // backend runs in UTC; compute consistently
}
function addNoStore(res) {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");
  res.set("Surrogate-Control", "no-store");
}

/* =========================
   Multer storage setup (unchanged)
   ========================= */
let storage, upload;

if (isS3Configured()) {
  console.log("✅ Using S3 storage for file uploads");
  
  console.log(`🪣 Target bucket: ${S3_CONFIG.bucketName}`);

  storage = multerS3({
    s3: s3Client,
    bucket: S3_CONFIG.bucketName,
    // Stored Content-Type comes from the bytes withSignatureCheck verified, not from sniffing or the client.
    contentType: (req, file, cb) => cb(null, file.detectedContentType),
    acl: 'private',
    serverSideEncryption: 'AES256',
    cacheControl: 'max-age=31536000',
    key: function (req, file, cb) {
      try {
        const { fileType, s3Path } = getFileTypeAndPath(file.fieldname, file.mimetype);
        const fallback = file.fieldname === "image" ? "profile_image" : `file_${fileType}`;
        cb(null, `${s3Path}${Date.now()}-${safeFileName(decodeUploadName(file.originalname), fallback)}`);
      } catch (err) {
        console.error('❌ Error generating S3 key:', err);
        cb(err);
      }
    },
    metadata: function (req, file, cb) {
      cb(null, uploadMetadata(file));
    }
  });
} else {
  console.log("⚠️ S3 not configured, falling back to local storage");
  // uploads/ is gitignored, so create it on first run (multer does not when destination is a function)
  require("fs").mkdirSync("uploads", { recursive: true });
  storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, "uploads/"),
    filename: (req, file, cb) => {
      cb(null, `${Date.now()}-${safeFileName(decodeUploadName(file.originalname), "file")}`);
    },
  });
}

upload = multer({
  storage: withSignatureCheck(storage),
  limits: { fileSize: S3_CONFIG.uploadSettings.maxFileSize, files: 3 },
  // Here we only need to know what kind of file this claims to be: the extension decides, or the client
  // MIME type when there is no usable extension. withSignatureCheck then checks the actual bytes.
  fileFilter: (req, file, cb) => {
    const name = decodeUploadName(file.originalname);
    const ext = extensionOf(name);
    const family = resolveFamily(name, file.mimetype);
    if (!family) {
      return cb(uploadRejected(`❌ File type ${ext || "(none)"} is not allowed. Please upload a PDF, Word document, or image (JPG, PNG, WebP).`), false);
    }
    if (!isFamilyAllowedForField(file.fieldname, family)) {
      return cb(uploadRejected(fieldRejectionMessage(file.fieldname) || "❌ That file can't be uploaded here."), false);
    }
    cb(null, true);
  }
});

/* =========================
   Routes
   ========================= */

// Case night config
router.get("/case-night-config", (req, res) => {
  try {
    addNoStore(res);
    res.json(req.portalSettings.caseNight);
  } catch (error) {
    console.error("❌ Error fetching case night config:", error);
    res.status(500).json({ error: "❌ Failed to fetch case night config." });
  }
});

/* ===================================================
   NEW: Public window status (start + deadline together)
   GET /api/applications/window-status
   =================================================== */
router.get("/window-status", (req, res) => {
  try {
    addNoStore(res);

    const isActive = !!req.portalSettings.window.isActive;
    const start = parseMaybeDate(req.portalSettings.window.applicationStart);
    const deadline = parseMaybeDate(req.portalSettings.window.applicationDeadline);

    const now = nowUtc();
    const hasStart = !!start;
    const hasDeadline = !!deadline;

    const isBeforeStart = isActive && hasStart ? now < start : false;
    const isAfterDeadline = isActive && hasDeadline ? now > deadline : false;
    const isOpen = isActive && (!hasStart || now >= start) && (!hasDeadline || now <= deadline);

    res.json({
      isActive,
      isOpen,
      isBeforeStart,
      isAfterDeadline,
      start: hasStart ? start.toISOString() : null,
      deadline: hasDeadline ? deadline.toISOString() : null,
      preStartMessage: req.portalSettings.window.preStartMessage || "Applications are not open yet.",
      deadlineMessage: req.portalSettings.window.message || "Application deadline has passed.",
      serverTime: now.toISOString(),
      timeUntilStart: isActive && hasStart && now < start ? (start - now) : null,
      timeRemaining: isActive && hasDeadline && now < deadline ? (deadline - now) : null,
    });
  } catch (error) {
    console.error("❌ Error checking window status:", error);
    res.status(500).json({ error: "❌ Failed to check window status." });
  }
});

/* ===================================================
   Application window + applicant sign-in (run before any upload)
   =================================================== */
// Rejects submissions and edits outside the window in deadlineConfig, before files reach S3
const requireApplicationWindow = (req, res, next) => {
  if (!req.portalSettings.window.isActive) return next();
  const now = nowUtc();
  const start = parseMaybeDate(req.portalSettings.window.applicationStart);
  const deadline = parseMaybeDate(req.portalSettings.window.applicationDeadline);

  if (start && now < start) {
    addNoStore(res);
    return res.status(400).json({
      error: "Applications are not open yet.",
      message: req.portalSettings.window.preStartMessage || "Please check back when the application opens.",
      start: start.toISOString(),
      serverTime: now.toISOString(),
      timeUntilStart: start - now
    });
  }
  if (deadline && now > deadline) {
    addNoStore(res);
    return res.status(400).json({
      error: "Application deadline has passed.",
      message: req.portalSettings.window.message,
      deadline: deadline.toISOString(),
      serverTime: now.toISOString()
    });
  }
  next();
};

// Applicants must apply with a UCSD account (exact @ucsd.edu, no subdomains)
const UCSD_EMAIL = /@ucsd\.edu$/i;

// Submissions must come from a signed-in Google account; its verified email is the application's email
const requireSignedInApplicant = async (req, res, next) => {
  const email = await getVerifiedEmail(req, res);
  if (!email) {
    return res.status(401).json({ error: "❌ Please sign in with Google before submitting your application." });
  }
  if (!UCSD_EMAIL.test(email)) {
    return res.status(403).json({ error: "❌ Please sign in with your UCSD Google account (@ucsd.edu) to apply." });
  }
  req.applicantEmail = email.toLowerCase();
  next();
};

// Rejects edits to an application the board has decided on, before any new files reach S3.
// Also sends the 404 for a missing application, so the route doesn't look it up again.
const rejectLockedApplication = async (req, res, next) => {
  try {
    addNoStore(res);
    const applicationKey = { cycle: getActiveCycle(req), email: req.params.email.toLowerCase() };
    const application = await Application.findOne(applicationKey);
    if (!application) {
      return res.status(404).json({ error: "❌ No application found for this email." });
    }
    if (!isEditableStatus(application.status)) {
      return res.status(403).json({ error: LOCKED_APPLICATION_ERROR });
    }
    const { deadline, now } = lockOptions(req);
    if (isDeadlinePassed(deadline, now)) {
      return res.status(403).json({ error: DEADLINE_LOCKED_ERROR });
    }
    res.locals.applicationKey = applicationKey;
    next();
  } catch (error) {
    console.error("❌ Error checking application lock:", error);
    res.status(500).json({ error: "❌ Failed to update application." });
  }
};

/* ===================================================
   File Upload Error Handler Middleware
   =================================================== */
const UPLOAD_FAILED_MESSAGE =
  "❌ We couldn't upload your files. Please try again in a few minutes. If it keeps failing, contact the TCG tech team.";

const handleUploadError = (error, req, res, next) => {
  console.error(`❌ Upload error: ${error.code || error.name}: ${error.message}`);

  if (error.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ 
      error: "❌ File too large. Maximum file size is 10MB." 
    });
  }

  if (error.code === 'UPLOAD_REJECTED' || (error.message && error.message.includes('File type'))) {
    return res.status(400).json({ error: error.message });
  }

  if (error.code === 'LIMIT_FILE_COUNT') {
    return res.status(400).json({
      error: "❌ Too many files. Upload at most three: a resume, a transcript and a profile picture."
    });
  }

  if (error.code === 'LIMIT_UNEXPECTED_FILE') {
    return res.status(400).json({
      error: "❌ Unexpected file. Upload one resume, one transcript and one profile picture only."
    });
  }

  if (error.name === 'MulterError') {
    return res.status(400).json({
      error: "❌ File upload error. Please check your files and try again."
    });
  }

  return res.status(500).json({ error: UPLOAD_FAILED_MESSAGE });
};

// Best-effort: runs after the response is sent; a failure is recorded, never thrown
async function sendConfirmationEmail(application) {
  if (!process.env.EMAIL_USER || !process.env.EMAIL_APP_PASSWORD) return;
  try {
    const result = await emailService.sendApplicationConfirmation(application);
    await Application.updateOne({ _id: application._id }, { $set: result.success
      ? { confirmationEmailSent: true, confirmationEmailSentAt: new Date(), confirmationEmailError: null }
      : { confirmationEmailSent: false, confirmationEmailError: result.error } });
  } catch (error) {
    console.error(`❌ Confirmation email bookkeeping failed for ${application._id}:`, error.message);
  }
}

/* ===================================================
   Submission (with start-time + deadline gating)
   =================================================== */
router.post(
  "/",
  requireApplicationWindow,
  requireSignedInApplicant,
  applicationSubmissionLimiter, // keyed by the signed-in account, so it runs after sign-in
  upload.fields([
    { name: "resume", maxCount: 1 },
    { name: "transcript", maxCount: 1 },
    { name: "image", maxCount: 1 },
  ]),
  handleUploadError, // Add error handler for upload errors
  async (req, res) => {
    try {
      const startTime = Date.now();
      // Validate required fields
      if (!req.body.fullName) {
        return res.status(400).json({ error: "❌ Full Name is required." });
      }

      const phoneNumber = normalizePhone(req.body.phoneNumber);
      if (!phoneNumber) {
        return res.status(400).json({ error: INVALID_PHONE_ERROR });
      }

      // Create application
      const newApplication = new Application({
        cycle: getActiveCycle(req),
        email: req.applicantEmail, // from the verified sign-in, never the form
        fullName: req.body.fullName,
        phoneNumber,
        studentYear: req.body.studentYear || "",
        major: req.body.major || "",
        appliedBefore: req.body.appliedBefore || "No",
        candidateType: req.body.candidateType || "Unknown",
        reason: req.body.reason || "",
        zombieAnswer: req.body.zombieAnswer || "",
        additionalInfo: req.body.additionalInfo || "",
        caseNightPreferences: parseCaseNightPreferences(req.body.caseNightPreferences),
        status: "Under Review",
        resume: req.files && req.files["resume"] ? 
          (isS3Configured() ? req.files["resume"][0].location : `/uploads/${req.files["resume"][0].filename}`) : null,
        transcript: req.files && req.files["transcript"] ? 
          (isS3Configured() ? req.files["transcript"][0].location : `/uploads/${req.files["transcript"][0].filename}`) : null,
        image: req.files && req.files["image"] ? 
          (isS3Configured() ? req.files["image"][0].location : `/uploads/${req.files["image"][0].filename}`) : null,
      });

      const beforeDbSave = Date.now();
      await newApplication.save();
      const afterDbSave = Date.now();
      console.log(`✅ Application saved to database: ${newApplication._id}`);
      console.log(`⏱️ Database save took: ${afterDbSave - beforeDbSave}ms`);

      // Send response immediately
      const beforeResponse = Date.now();
      res.status(201).json({
        message: "✅ Application submitted successfully!",
        application: toApplicantView(newApplication, lockOptions(req)),
      });
      const afterResponse = Date.now();
      console.log(`⏱️ Response sent (${afterResponse - beforeResponse}ms)`);
      console.log(`⏱️ Total request time: ${afterResponse - startTime}ms`);

      // Confirmation email goes out after the response, so the applicant never waits on it
      sendConfirmationEmail(newApplication);
    } catch (error) {
      if (error.code === 11000 || error.name === 'ValidationError') {
        // These errors echo the applicant's email / field values, so don't log them in full
        console.warn(`⚠️ Submission rejected: ${error.name}${error.code ? ` (${error.code})` : ''}`);
      } else {
        console.error("❌ Error submitting application:", error);
      }

      if (error.code === 11000) {
        // Unique index on cycle and email
        res.status(409).json({ error: DUPLICATE_APPLICATION_ERROR });
      } else if (error.name === 'ValidationError') {
        res.status(400).json({ error: `❌ ${Object.values(error.errors).map(e => e.message).join(', ')}` });
      } else if ((error.message && error.message.includes('signature')) || error.code === 'SignatureDoesNotMatch') {
        console.error("🔐 S3 signature error:", error.code || error.message);
        res.status(500).json({ error: UPLOAD_FAILED_MESSAGE });
      } else if (error.message && error.message.includes('Access Denied')) {
        console.error("🚫 S3 Access Denied - Check bucket permissions");
        res.status(500).json({ 
          error: "❌ File upload permission error. Please contact support." 
        });
      } else if (error.name === 'MulterError') {
        console.error("📁 Multer Error:", error.code);
        if (error.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({ 
            error: "❌ File too large. Maximum file size is 10MB." 
          });
        } else {
          res.status(400).json({ 
            error: "❌ File upload error. Please check your files and try again." 
          });
        }
      } else {
        res.status(500).json({ error: "❌ Failed to submit application." });
      }
    }
  }
);

// Back-compat: deadline status only (unchanged shape)
router.get("/deadline-status", (req, res) => {
  try {
    addNoStore(res);
    const now = nowUtc();
    const deadline = parseMaybeDate(req.portalSettings.window.applicationDeadline);
    const isDeadlinePassed = req.portalSettings.window.isActive && deadline ? now > deadline : false;
    
    res.json({
      isActive: !!req.portalSettings.window.isActive,
      isDeadlinePassed,
      deadline: deadline ? deadline.toISOString() : null,
      message: isDeadlinePassed ? req.portalSettings.window.message : null,
      timeRemaining: (deadline && now < deadline) ? Math.max(0, deadline - now) : null
    });
  } catch (error) {
    console.error("Error checking deadline status:", error);
    res.status(500).json({ error: "Failed to check deadline status." });
  }
});

// Cycle-scoped lightweight dashboard summaries.
router.get("/summaries", requireAdminAuth, selectCycle, scopeApplicationRead, generalApiLimiter, async (req, res, next) => {
  try { addNoStore(res); res.json(await Application.aggregate(summaryPipeline({ cycle: req.cycle, ...req.applicationReadFilter }))); } catch (error) { next(error); }
});

router.get("/cycles", requireAdminAuth, generalApiLimiter, async (req, res) => {
  try {
    addNoStore(res);
    const activeCycle = getActiveCycle(req);
    const cycles = await Application.distinct("cycle");
    res.json({ activeCycle, cycles: [...new Set([activeCycle, ...cycles.filter(Boolean)])].sort().reverse() });
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch recruitment cycles." });
  }
});

// All applications (array only)
router.get("/all", requireAdminAuth, selectCycle, scopeApplicationRead, generalApiLimiter, async (req, res) => {
  try {
    addNoStore(res);
    const applications = await Application.find({ cycle: req.cycle, ...req.applicationReadFilter }).sort({ createdAt: -1 }).lean();
    res.json(applications);
  } catch (error) {
    console.error("❌ Error fetching all applications:", error);
    res.status(500).json({ error: "❌ Failed to fetch applications." });
  }
});

// Paginated list
router.get("/", requireAdminAuth, selectCycle, scopeApplicationRead, generalApiLimiter, async (req, res) => {
  try {
    addNoStore(res);
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    const maxLimit = 200;
    const actualLimit = Math.min(limit, maxLimit);
    const skip = (page - 1) * actualLimit;
    const totalApplications = await Application.countDocuments({ cycle: req.cycle, ...req.applicationReadFilter });
    const applications = await Application.find({ cycle: req.cycle, ...req.applicationReadFilter })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(actualLimit)
      .lean();
    const totalPages = Math.ceil(totalApplications / actualLimit);
    const hasNextPage = page < totalPages;
    const hasPrevPage = page > 1;
    
    res.json({
      applications,
      pagination: {
        currentPage: page,
        totalPages,
        totalApplications,
        applicationsPerPage: actualLimit,
        hasNextPage,
        hasPrevPage,
        nextPage: hasNextPage ? page + 1 : null,
        prevPage: hasPrevPage ? page - 1 : null
      }
    });
  } catch (error) {
    console.error("❌ Error fetching applications:", error);
    res.status(500).json({ error: "❌ Failed to fetch applications." });
  }
});

// A local file is served only through a short-lived capability issued below.
router.get("/local-file/:key", serveLocalFile);

// Signed file URL - admins, or the applicant who owns the file
router.get("/file-url/*", requireFileAccess, generalApiLimiter, async (req, res) => {
  try {
    addNoStore(res);
    const s3Key = req.fileKey; // normalized and authorized by requireFileAccess
    const url = isS3Configured()
      ? await getSignedUrl(s3Key, 3600)
      : createLocalFileUrl(s3Key);
    await recordAudit({ action: "file.link", actor: req.verifiedEmail, target: fileReference(s3Key) });
    res.json({ url });
  } catch (error) {
    console.error("❌ Error generating file URL:", error);
    res.status(500).json({ error: "❌ Failed to generate file URL." });
  }
});

router.get("/email/:email/schedule", verifyFirebaseOwner, generalApiLimiter, async (req, res, next) => {
  try {
    addNoStore(res);
    const schedules = await applicantSchedule(getActiveCycle(req), req.verifiedEmail);
    res.json({ schedules });
  } catch (error) {
    next(error);
  }
});

// By email - allow applicants to view their own application
router.get("/email/:email", verifyFirebaseOwner, generalApiLimiter, async (req, res) => {
  try {
    addNoStore(res);
    const { email } = req.params;
    const application = await Application.findOne({ cycle: getActiveCycle(req), email: email.toLowerCase() });
    if (!application) {
      return res.status(404).json({ error: "❌ No application found for this email." });
    }
    res.json(toApplicantView(application, lockOptions(req)));
  } catch (error) {
    console.error("❌ Error fetching application by email:", error);
    res.status(500).json({ error: "❌ Failed to fetch application." });
  }
});

router.get("/export-by-status", requireAdminAuth, selectCycle, requireApplicationExport, generalApiLimiter, async (req, res) => {
  try {
    let { statuses } = req.query;
    
    if (!statuses) {
      return res.status(400).json({ error: "❌ Statuses parameter is required" });
    }

    // Parse applications by statuses, comma separated
    const statusArray = Array.isArray(statuses) 
      ? statuses.map(s => s.trim())
      : statuses.split(',').map(s => s.trim());

    const applications = await Application.find({ 
      cycle: req.cycle,
      status: { $in: statusArray } 
    })
      .sort({ createdAt: -1 })
      .lean();

    if (applications.length === 0) {
      return res.status(404).json({ error: "❌ No applications found for specified statuses" });
    }

    // Create CSV content
    const csvHeaders = [
      'Name',
      'Email',
      'Phone',
      'Major',
      'Student Year',
      'Candidate Type',
      'Case Night Preferences',
      'Status',
      'Applied Before',
      'Reason',
      'Zombie Answer',
      'Additional Info',
      'Cycle',
      'Created Date',
      'Created Time',
      'Updated Date',
      'Updated Time'
    ];

    const csvRows = [csvHeaders.join(',')];

    applications.forEach(app => {
      const row = [
        app.fullName,
        app.email,
        app.phoneNumber,
        app.major,
        app.studentYear,
        app.candidateType,
        (app.caseNightPreferences || []).join(', '),
        app.status,
        app.appliedBefore,
        app.reason,
        app.zombieAnswer,
        app.additionalInfo,
        app.cycle,
        new Date(app.createdAt).toLocaleDateString(),
        new Date(app.createdAt).toLocaleTimeString(),
        new Date(app.updatedAt).toLocaleDateString(),
        new Date(app.updatedAt).toLocaleTimeString()
      ].map(csvCell);
      csvRows.push(row.join(','));
    });


    const csvContent = csvRows.join('\n');

    await recordAudit({ action: "applications.exported", actor: req.verifiedEmail, target: req.cycle,
      cycle: req.cycle, count: applications.length, resourceIds: applications.map((app) => app._id) });
    // Set response headers for file download
    res.setHeader('Content-Type', 'text/csv');
    const statusLabel = statusArray.length === 1 
      ? statusArray[0].replace(/[^a-zA-Z0-9]/g, '-') 
      : 'multiple-statuses';
    res.setHeader('Content-Disposition', `attachment; filename="applicants-${statusLabel}-${new Date().toISOString().split('T')[0]}.csv"`);
    
    res.send(csvContent);

  } catch (error) {
    console.error("❌ Error exporting applications by status:", error);
    res.status(500).json({ error: "❌ Failed to export applications by status/." });
  }
});

// By ID - require admin authentication
router.get("/:id", requireAdminAuth, selectCycle, scopeApplicationRead, generalApiLimiter, async (req, res) => {
  try {
    addNoStore(res);
    const { id } = req.params;
    
    // Check if the ID looks like an email parameter (common mistake)
    if (id.includes('email=')) {
      return res.status(400).json({ 
        error: "❌ Invalid request format. Use /api/applications/email/{email} to find by email.",
        hint: "It looks like you're trying to search by email. Use the correct endpoint format."
      });
    }
    
    // Validate that the ID is a valid MongoDB ObjectId
    if (!/^[0-9a-fA-F]{24}$/.test(id)) {
      return res.status(400).json({ 
        error: "❌ Invalid ID format. Expected a 24-character hexadecimal string.",
        receivedId: id
      });
    }
    
    const allowed = req.applicationReadFilter?._id?.$in;
    if (allowed && !allowed.some(value => String(value) === id)) return res.status(404).json({ error: "Application not found." });
    const application = await Application.findOne({ _id: id, cycle: req.cycle });
    if (!application) {
      return res.status(404).json({ error: "❌ No application found for this ID." });
    }
    res.json(application);
  } catch (error) {
    console.error("❌ Error fetching application by ID:", error);
    res.status(500).json({ error: "❌ Failed to fetch application." });
  }
});

// Update by email
router.put("/email/:email", verifyFirebaseOwner, generalApiLimiter, requireApplicationWindow, rejectLockedApplication, upload.fields([
  { name: "resume", maxCount: 1 },
  { name: "transcript", maxCount: 1 },
  { name: "image", maxCount: 1 },
]), handleUploadError, async (req, res) => {
  try {
    addNoStore(res);

    // Phone is optional on edit (only validated when sent)
    let phoneNumber;
    if (req.body.phoneNumber !== undefined) {
      phoneNumber = normalizePhone(req.body.phoneNumber);
      if (!phoneNumber) {
        return res.status(400).json({ error: INVALID_PHONE_ERROR });
      }
    }

    const updateData = {
      fullName: req.body.fullName,
      phoneNumber,
      studentYear: req.body.studentYear,
      major: req.body.major,
      appliedBefore: req.body.appliedBefore,
      candidateType: req.body.candidateType,
      reason: req.body.reason,
      zombieAnswer: req.body.zombieAnswer,
      additionalInfo: req.body.additionalInfo,
      caseNightPreferences: parseCaseNightPreferences(req.body.caseNightPreferences),
    };

    if (req.files && req.files["resume"]) {
      updateData.resume = isS3Configured() ? req.files["resume"][0].location : `/uploads/${req.files["resume"][0].filename}`;
    }
    if (req.files && req.files["transcript"]) {
      updateData.transcript = isS3Configured() ? req.files["transcript"][0].location : `/uploads/${req.files["transcript"][0].filename}`;
    }
    if (req.files && req.files["image"]) {
      updateData.image = isS3Configured() ? req.files["image"][0].location : `/uploads/${req.files["image"][0].filename}`;
    }

    // Only matches while still Under Review, so a decision made during the upload isn't overwritten
    const updatedApplication = await Application.findOneAndUpdate(
      { ...res.locals.applicationKey, status: EDITABLE_STATUS_FILTER },
      updateData,
      { new: true, runValidators: true }
    );
    if (!updatedApplication) {
      return res.status(403).json({ error: LOCKED_APPLICATION_ERROR });
    }

    res.json({
      message: "✅ Application updated successfully!",
      application: toApplicantView(updatedApplication, lockOptions(req)),
    });
  } catch (error) {
    console.error("❌ Error updating application:", error);
    if (error.name === 'ValidationError') {
      return res.status(400).json({ error: `❌ ${Object.values(error.errors).map(e => e.message).join(', ')}` });
    }
    res.status(500).json({ error: "❌ Failed to update application." });
  }
});

// Status update
router.put("/:id", requireStatusChangePermission, selectCycle, async (req, res) => {
  try {
    addNoStore(res);
    const { status, notes } = req.body;
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid application id." });

    if (!["Under Review", "Case Night - Yes", "Case Night - No", "Final Interview - Yes", "Final Interview - No", "Final Interview - Maybe", "Accepted", "Rejected"].includes(status)) {
      return res.status(400).json({ error: "❌ Invalid status value" });
    }

    const statusHistoryEntry = {
      status,
      changedBy: req.admin.email,
      changedAt: new Date(),
      notes: notes || ""
    };

    const updatedApplication = await withAuditTransaction(async (session) => {
      const query = { _id: req.params.id, cycle: req.cycle };
      const current = await Application.findOne(query, "status", { session });
      if (!current) return null;
      const updated = await Application.findOneAndUpdate(query, { status, $push: { statusHistory: statusHistoryEntry } }, { new: true, session });
      await recordAudit({ action: "application.status", actor: req.verifiedEmail, target: req.params.id, applicationId: req.params.id,
        cycle: req.cycle, previous: current.status, current: status }, session);
      return updated;
    });
    if (!updatedApplication) return res.status(404).json({ error: "❌ Application not found" });

    res.json(updatedApplication);
  } catch (error) {
    console.error("❌ Error updating status:", error);
    res.status(500).json({ error: "❌ Failed to update application status." });
   }
});

// Admin correction of an applicant's phone number
router.patch("/:id/phone", requireApplicationEditPermission, selectCycle, async (req, res) => {
  try {
    addNoStore(res);
    const phoneNumber = normalizePhone(req.body.phoneNumber);
    if (!phoneNumber) {
      return res.status(400).json({ error: INVALID_PHONE_ERROR });
    }

    const updatedApplication = await Application.findOneAndUpdate(
      { _id: req.params.id, cycle: req.cycle },
      { phoneNumber },
      { new: true }
    );
    if (!updatedApplication) {
      return res.status(404).json({ error: "❌ Application not found" });
    }

    res.json({ phoneNumber: updatedApplication.phoneNumber });
  } catch (error) {
    console.error("❌ Error updating phone number:", error);
    res.status(500).json({ error: "❌ Failed to update phone number." });
  }
});

// Comments
router.post("/:id/comment", requireCommentPermission, selectCycle, async (req, res) => {
  try {
    addNoStore(res);
    const { comment } = req.body;

    if (!comment) {
      return res.status(400).json({ error: "❌ Comment is required." });
    }

    const commentEntry = {
      _id: new mongoose.Types.ObjectId(),
      comment: comment.trim(),
      commentedBy: req.admin.email,
      commentedAt: new Date(),
      adminName: req.admin.name
    };

    const updatedApplication = await withAuditTransaction(async (session) => {
      const updated = await Application.findOneAndUpdate(
        { _id: req.params.id, cycle: req.cycle }, { $push: { comments: commentEntry } }, { new: true, session }
      );
      if (updated) await recordAudit({ action: "comment.added", actor: req.verifiedEmail,
        target: String(commentEntry._id), applicationId: req.params.id, cycle: req.cycle }, session);
      return updated;
    });
    if (!updatedApplication) return res.status(404).json({ error: "❌ Application not found" });

    res.json({
      message: "✅ Comment added successfully",
      comment: commentEntry,
      totalComments: updatedApplication.comments.length
    });
  } catch (error) {
    console.error("❌ Error adding comment:", error);
    res.status(500).json({ error: "❌ Failed to add comment." });
  }
});

// Removes one comment with a single atomic $pull. Resolves to { application } on success,
// or { missing: "application" | "comment" } saying which half of the lookup failed.
async function deleteCommentById(applicationId, commentId, cycle, session) {
  const updated = await Application.findOneAndUpdate(
    { _id: applicationId, cycle, "comments._id": commentId },
    { $pull: { comments: { _id: commentId } } },
    { new: true, session }
  );
  if (updated) return { application: updated };

  const exists = await Application.findOne({ _id: applicationId, cycle }, "_id", { session });
  return { missing: exists ? "comment" : "application" };
}

router.delete("/:id/comments/:commentId", requireDeleteCommentPermission, selectCycle, async (req, res) => {
  try {
    addNoStore(res);
    const { id, commentId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(commentId)) {
      return res.status(400).json({ error: "❌ Invalid application or comment id." });
    }

    const result = await withAuditTransaction(async (session) => {
      const outcome = await deleteCommentById(id, commentId, req.cycle, session);
      if (outcome.application) await recordAudit({ action: "comment.removed", actor: req.verifiedEmail,
        target: commentId, applicationId: id, cycle: req.cycle }, session);
      return outcome;
    });
    if (result.missing === "application") {
      return res.status(404).json({ error: "❌ Application not found" });
    }
    if (result.missing === "comment") {
      return res.status(404).json({ error: "❌ Comment not found" });
    }

    console.log("Comment deleted", { applicationId: id, commentId, deletedBy: req.admin.email });

    res.json({
      message: "✅ Comment deleted successfully",
      totalComments: result.application.comments.length
    });
  } catch (error) {
    console.error("❌ Error deleting comment:", error);
    res.status(500).json({ error: "❌ Failed to delete comment." });
  }
});

// Deletion uses the same normalized records as scheduling and grading.
router.delete("/:id", requireAdminAuth, requireSuperAdmin, selectCycle, generalApiLimiter, async (req, res) => {
  addNoStore(res);
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid application id." });
  if (req.body?.confirmation !== req.params.id) return res.status(400).json({ error: "Confirm the application id before deleting." });
  try {
    const result = await require("../services/applicantCleanup").deleteApplicant(req.params.id, req.cycle, req.verifiedEmail);
    res.json({ message: "Application deleted. Uploaded file cleanup is queued.", ...result });
  } catch (error) {
    if (!error.status) console.error("Application deletion failed:", error.code || error.name);
    res.status(error.status || 500).json({ error: error.status ? error.message : "Unable to delete the application." });
  }
});

module.exports = router;
