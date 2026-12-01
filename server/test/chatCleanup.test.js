// Run from the server folder with: node --test test/chatCleanup.test.js
// These tests never use a real database.
const test = require("node:test");
const assert = require("node:assert/strict");
const proxyquire = require("proxyquire").noCallThru();

test("cleanup is off unless it is turned on exactly", (t) => {
  const previous = process.env.CHAT_CLEANUP_ENABLED;
  t.after(() => {
    if (previous === undefined) delete process.env.CHAT_CLEANUP_ENABLED;
    else process.env.CHAT_CLEANUP_ENABLED = previous;
  });

  let runs = 0;
  const schedules = [];
  const { startChatCleanupJob } = proxyquire("../src/jobs/chatCleanupJob", {
    "node-cron": { schedule: (...args) => schedules.push(args) },
    "../services/chatCleanupService": {
      deleteExpiredChats: async () => {
        runs += 1;
      },
    },
  });

  delete process.env.CHAT_CLEANUP_ENABLED;
  startChatCleanupJob();
  for (const value of ["", "false", "1", "TRUE", "yes"]) {
    process.env.CHAT_CLEANUP_ENABLED = value;
    startChatCleanupJob();
  }
  assert.equal(schedules.length, 0);

  process.env.CHAT_CLEANUP_ENABLED = "true";
  startChatCleanupJob();
  assert.equal(schedules.length, 1);
  assert.equal(schedules[0][0], "30 3 * * *");
  assert.deepEqual(schedules[0][2], { timezone: "Asia/Kolkata" });

  // Starting the server must never delete anything.
  assert.equal(runs, 0);
});
