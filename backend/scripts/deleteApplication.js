const { readActiveCycle } = require("../config/cycleConfig");
const mongoose = require('mongoose');
const Application = require('../models/Application');
const { deleteApplicant } = require('../services/applicantCleanup');
require('dotenv').config();

// Recorded as the actor in the recovery archive and audit log.
const ACTOR = "script:deleteApplication";

const deleteApplication = async (args = process.argv.slice(2)) => {
  let ownsConnection = false;
  try {
    // Connect to MongoDB (an already-open connection is reused, e.g. by tests)
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(process.env.MONGO_URI);
      ownsConnection = true;
    }
    console.log("Connected to MongoDB");
    const cycle = await readActiveCycle();
    console.log(`Recruitment cycle: ${cycle}`);

    
    if (args.length === 0) {
      console.log("Usage: node deleteApplication.js <email>");
      console.log("Example: node deleteApplication.js test@example.com");
      return;
    }

    const email = args[0];
    
    // Find application by email
    const application = await Application.findOne({ cycle, email: email.trim().toLowerCase() });
    
    if (!application) {
      console.log(`❌ No application found for email: ${email}`);
      return;
    }

    console.log(`📋 Found application for: ${application.fullName} (${application.email})`);
    console.log(`📅 Submitted: ${application.createdAt}`);
    console.log(`📊 Status: ${application.status}`);
    
    // Delete the application
    await deleteApplicant(String(application._id), cycle, ACTOR);
    
    console.log(`✅ Application deleted successfully for: ${email}`);
    
  } catch (error) {
    console.error("❌ Error deleting application:", error);
  } finally {
    if (ownsConnection) await mongoose.disconnect();
    console.log("Disconnected from MongoDB");
  }
};

module.exports = { run: deleteApplication };

// Run the script
if (require.main === module) deleteApplication();


