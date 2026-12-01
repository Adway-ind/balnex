const MAX_ATTEMPTS = 5;

/**
 * Run a database transaction again if the database cancelled it because of a
 * deadlock. The cancelled attempt is rolled back, so it saves nothing.
 *
 * `run` must be a whole transaction. It must not send anything outside the
 * database, because it may run more than once.
 */
async function retryDeadlock(run) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (error.code !== "ER_LOCK_DEADLOCK" || attempt >= MAX_ATTEMPTS) {
        throw error;
      }

      // Wait a random time, so the same requests don't collide again.
      await new Promise((resolve) =>
        setTimeout(resolve, attempt * 20 + Math.random() * 50),
      );
    }
  }
}

module.exports = { retryDeadlock };
