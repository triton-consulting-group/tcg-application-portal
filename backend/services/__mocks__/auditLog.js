const { fileReference } = jest.requireActual("../auditLog");
module.exports = {
  fileReference,
  withAuditTransaction: (work) => work({}),
  recordStatusChanges: jest.fn().mockResolvedValue(undefined),
  recordAudit: jest.fn().mockResolvedValue(undefined)
};
