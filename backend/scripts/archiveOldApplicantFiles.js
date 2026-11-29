#!/usr/bin/env node
/**
 * Move old applicant uploads to a private archive bucket.
 *
 * Admin-run only. Uses the default AWS credential provider chain
 * (env / shared profile / SSO) of whoever runs it. It deliberately does not
 * load dotenv or the portal's app keys.
 *
 * Dry run is the default and changes nothing. See docs/ARCHIVE_BUCKET.md.
 */
const {
  S3Client,
  ListObjectsV2Command,
  CopyObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand
} = require('@aws-sdk/client-s3');

const DEFAULT_PREFIXES = ['resumes/', 'transcripts/', 'images/', 'other/'];
const DEFAULT_REGION = 'us-west-1';
const MAX_COPY_SIZE = 5 * 1024 * 1024 * 1024; // single CopyObject limit

const USAGE = `Usage:
  node scripts/archiveOldApplicantFiles.js --source-bucket <name> --archive-bucket <name> --before <YYYY-MM-DD> [options]

Options:
  --source-bucket <name>   Live bucket to read from (required)
  --archive-bucket <name>  Private archive bucket to copy into (required)
  --before <YYYY-MM-DD>    Only objects last modified before this date, UTC (required)
  --region <region>        AWS region (default: ${DEFAULT_REGION})
  --prefix <prefix>        Limit to a prefix; repeatable (default: ${DEFAULT_PREFIXES.join(' ')})
  --apply                  Copy and verify. Without it this is a dry run.
  --delete-source          With --apply: delete each source object after it verifies
  --verbose                Print S3 keys (they contain applicant file names)
  --help                   Show this help
`;

function parseArgs(argv) {
  const opts = {
    sourceBucket: null,
    archiveBucket: null,
    before: null,
    region: DEFAULT_REGION,
    prefixes: [],
    apply: false,
    deleteSource: false,
    verbose: false,
    help: false
  };
  const needValue = (flag, i) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`${flag} requires a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--source-bucket': opts.sourceBucket = needValue(a, i++); break;
      case '--archive-bucket': opts.archiveBucket = needValue(a, i++); break;
      case '--before': opts.before = needValue(a, i++); break;
      case '--region': opts.region = needValue(a, i++); break;
      case '--prefix': opts.prefixes.push(needValue(a, i++)); break;
      case '--apply': opts.apply = true; break;
      case '--delete-source': opts.deleteSource = true; break;
      case '--verbose': opts.verbose = true; break;
      case '--help': case '-h': opts.help = true; break;
      default: throw new Error(`Unknown argument: ${a}`);
    }
  }
  if (opts.help) return opts;

  if (!opts.sourceBucket) throw new Error('--source-bucket is required');
  if (!opts.archiveBucket) throw new Error('--archive-bucket is required');
  if (!opts.before) throw new Error('--before <YYYY-MM-DD> is required');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.before)) {
    throw new Error('--before must be a date in YYYY-MM-DD format');
  }
  const d = new Date(`${opts.before}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== opts.before) {
    throw new Error(`--before is not a valid calendar date: ${opts.before}`);
  }
  opts.beforeDate = d;
  if (opts.sourceBucket === opts.archiveBucket) {
    throw new Error('--source-bucket and --archive-bucket must be different');
  }
  if (opts.deleteSource && !opts.apply) {
    throw new Error('--delete-source can only be used together with --apply');
  }
  if (opts.prefixes.length === 0) opts.prefixes = DEFAULT_PREFIXES.slice();
  return opts;
}

// Keeps objects strictly older than the cutoff (LastModified < beforeDate).
function selectObjects(objects, beforeDate) {
  const cutoff = beforeDate.getTime();
  return objects.filter((o) => o.LastModified && new Date(o.LastModified).getTime() < cutoff);
}

async function listObjects(client, bucket, prefix) {
  const all = [];
  let token;
  do {
    const res = await client.send(new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: prefix,
      ContinuationToken: token
    }));
    for (const o of res.Contents || []) all.push(o);
    token = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (token);
  return all;
}

const cleanEtag = (etag) => String(etag || '').replace(/"/g, '');
const isMultipart = (etag) => /-\d+$/.test(cleanEtag(etag));

const isNotFound = (err) =>
  Boolean(err && (err.name === 'NotFound' || (err.$metadata && err.$metadata.httpStatusCode === 404)));

function matches(src, dst) {
  if (src.ContentLength !== dst.ContentLength) return false;
  if (isMultipart(src.ETag) || isMultipart(dst.ETag)) return true;
  return cleanEtag(src.ETag) === cleanEtag(dst.ETag);
}

// Returns { deleted, alreadyArchived }. An object already in the archive with a
// matching size/ETag is not copied again, so its LastModified (and therefore
// the archive bucket's expiry clock) is left alone.
async function archiveOne({ client, sourceBucket, archiveBucket, obj, deleteSource }) {
  const key = obj.Key;
  if ((obj.Size || 0) > MAX_COPY_SIZE) {
    throw new Error('object is larger than 5 GB, not supported by this script');
  }
  const src = await client.send(new HeadObjectCommand({ Bucket: sourceBucket, Key: key }));

  let existing = null;
  try {
    existing = await client.send(new HeadObjectCommand({ Bucket: archiveBucket, Key: key }));
  } catch (err) {
    if (!isNotFound(err)) throw err;
  }

  const alreadyArchived = Boolean(existing && matches(src, existing));
  if (!alreadyArchived) {
    const copySource = `${sourceBucket}/${key.split('/').map(encodeURIComponent).join('/')}`;
    await client.send(new CopyObjectCommand({
      Bucket: archiveBucket,
      Key: key,
      CopySource: copySource,
      MetadataDirective: 'COPY',
      ServerSideEncryption: 'AES256'
    }));
    const dst = await client.send(new HeadObjectCommand({ Bucket: archiveBucket, Key: key }));
    if (src.ContentLength !== dst.ContentLength) {
      throw new Error(`verify failed: size mismatch (${src.ContentLength} vs ${dst.ContentLength})`);
    }
    if (!matches(src, dst)) {
      throw new Error('verify failed: ETag mismatch');
    }
  }

  if (deleteSource) {
    await client.send(new DeleteObjectCommand({ Bucket: sourceBucket, Key: key }));
    return { deleted: true, alreadyArchived };
  }
  return { deleted: false, alreadyArchived };
}

async function archiveObjects({ client, sourceBucket, archiveBucket, objects, apply, deleteSource, verbose, log = () => {} }) {
  const result = { total: objects.length, bytes: 0, copied: 0, alreadyArchived: 0, verified: 0, deleted: 0, failed: 0, errors: [] };
  for (const o of objects) result.bytes += o.Size || 0;
  if (!apply) return result;

  for (const obj of objects) {
    try {
      const r = await archiveOne({ client, sourceBucket, archiveBucket, obj, deleteSource });
      if (r.alreadyArchived) result.alreadyArchived++; else result.copied++;
      result.verified++;
      if (r.deleted) result.deleted++;
      if (verbose) log(`${r.alreadyArchived ? 'already archived' : 'archived'} ${obj.Key}${r.deleted ? ' (source deleted)' : ''}`);
    } catch (err) {
      result.failed++;
      result.errors.push({ key: obj.Key, message: err.message });
      if (verbose) log(`FAILED ${obj.Key}: ${err.message}`);
    }
  }
  return result;
}

async function main(argv = process.argv.slice(2), { client, log = console.log, errLog = console.error } = {}) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    errLog(`Error: ${err.message}\n`);
    errLog(USAGE);
    return 1;
  }
  if (opts.help) {
    log(USAGE);
    return 0;
  }

  const s3 = client || new S3Client({ region: opts.region });
  log(opts.apply ? 'Mode: APPLY' : 'Mode: DRY RUN (nothing will be changed)');
  log(`Cutoff: objects last modified before ${opts.before} (UTC)`);

  let failed = 0;
  const totals = { total: 0, bytes: 0, copied: 0, alreadyArchived: 0, deleted: 0 };
  const allErrors = [];
  for (const prefix of opts.prefixes) {
    let selected;
    try {
      selected = selectObjects(await listObjects(s3, opts.sourceBucket, prefix), opts.beforeDate);
    } catch (err) {
      errLog(`Error listing ${prefix}: ${err.message}`);
      failed++;
      continue;
    }
    if (opts.verbose) selected.forEach((o) => log(`  ${o.Key}`));
    const r = await archiveObjects({
      client: s3,
      sourceBucket: opts.sourceBucket,
      archiveBucket: opts.archiveBucket,
      objects: selected,
      apply: opts.apply,
      deleteSource: opts.deleteSource,
      verbose: opts.verbose,
      log
    });
    log(`${prefix}  objects: ${r.total}  bytes: ${r.bytes}` +
      (opts.apply ? `  copied: ${r.copied}  already archived: ${r.alreadyArchived}  deleted: ${r.deleted}  failed: ${r.failed}` : ''));
    totals.total += r.total;
    totals.bytes += r.bytes;
    totals.copied += r.copied;
    totals.alreadyArchived += r.alreadyArchived;
    totals.deleted += r.deleted;
    failed += r.failed;
    allErrors.push(...r.errors);
  }

  log(`Total  objects: ${totals.total}  bytes: ${totals.bytes}` +
    (opts.apply ? `  copied: ${totals.copied}  already archived: ${totals.alreadyArchived}  deleted: ${totals.deleted}  failed: ${failed}` : ''));
  if (allErrors.length) {
    errLog(`${allErrors.length} object(s) failed. Re-run with --verbose to see keys and reasons.`);
    if (opts.verbose) allErrors.forEach((e) => errLog(`  ${e.key}: ${e.message}`));
  }
  return failed > 0 ? 1 : 0;
}

module.exports = { parseArgs, selectObjects, listObjects, archiveObjects, main, DEFAULT_PREFIXES };

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }).catch((err) => {
    console.error(`Fatal: ${err.message}`);
    process.exitCode = 1;
  });
}
