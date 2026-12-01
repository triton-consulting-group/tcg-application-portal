// After a grading run, compares the saved grades with what each caser's last save should have been.
const fs = require("fs");
const cfg = require("./lib/config");
const { MongoClient, ObjectId } = cfg.backendRequire("mongoose").mongo;
const finalResult = require("./lib/final-result");

module.exports = async ({ roundId, casers }) => {
  const { mongoUri } = JSON.parse(fs.readFileSync(cfg.STACK_FILE, "utf8"));
  const client = await MongoClient.connect(mongoUri);
  const grades = await client.db().collection("evaluations").find({ roundId: new ObjectId(roundId) }).toArray();
  await client.close();

  const byKey = new Map(grades.map((g) => [`${g.applicationId}|${g.evaluator}`, g.result]));
  let expected = 0, graded = 0, matching = 0;
  for (const caser of casers) {
    for (const id of caser.groups.flatMap((g) => g.members)) {
      expected++;
      const result = byKey.get(`${id}|${caser.email}`);
      if (result) graded++;
      if (result === finalResult(id).final) matching++;
    }
  }
  return { expected, graded, matching, duplicates: grades.length - byKey.size };
};
