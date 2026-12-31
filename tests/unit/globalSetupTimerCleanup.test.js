// Batch 2 review remediation, finding 4 ("MongoDB Test Setup Timer
// Cleanup"). tests/globalSetup.js races MongoMemoryReplSet.create()
// against a setTimeout-based deadline; the timer handle previously was
// never captured, so on a SUCCESSFUL start the losing timer branch was
// simply left running for up to 60s with nothing to cancel it.
//
// This is tested here, in the unit suite (no real MongoDB/network
// required), by mocking `mongodb-memory-server` entirely and spying on
// the global setTimeout/clearTimeout — exactly the "appropriate test...
// without making the test setup unnecessarily complex" the finding asked
// for, rather than trying to exercise this through the (here,
// non-executable) real integration suite.
describe('tests/globalSetup.js — startup timer cleanup', () => {
  afterEach(() => {
    jest.resetModules();
    jest.restoreAllMocks();
    delete process.env.MONGODB_URI_TEST;
  });

  test('clears the startup deadline timer after a successful start', async () => {
    const fakeMongod = { getUri: () => 'mongodb://127.0.0.1:27017/fake-test-db' };
    jest.doMock('mongodb-memory-server', () => ({
      MongoMemoryReplSet: { create: jest.fn().mockResolvedValue(fakeMongod) },
    }));
    const setTimeoutSpy = jest.spyOn(global, 'setTimeout');
    const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');

    // eslint-disable-next-line global-require
    const globalSetup = require('../globalSetup');
    await globalSetup();

    expect(setTimeoutSpy).toHaveBeenCalledTimes(1);
    const timerHandle = setTimeoutSpy.mock.results[0].value;
    expect(clearTimeoutSpy).toHaveBeenCalledWith(timerHandle);
    expect(process.env.MONGODB_URI_TEST).toBe('mongodb://127.0.0.1:27017/fake-test-db');
  });

  test('still clears the timer (and still reports the original error) when startup fails', async () => {
    const simulatedError = new Error('simulated: Download failed, Status Code is 403');
    jest.doMock('mongodb-memory-server', () => ({
      MongoMemoryReplSet: { create: jest.fn().mockRejectedValue(simulatedError) },
    }));
    const setTimeoutSpy = jest.spyOn(global, 'setTimeout');
    const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    // eslint-disable-next-line global-require
    const globalSetup = require('../globalSetup');
    await expect(globalSetup()).rejects.toThrow('simulated: Download failed, Status Code is 403');

    expect(setTimeoutSpy).toHaveBeenCalledTimes(1);
    const timerHandle = setTimeoutSpy.mock.results[0].value;
    expect(clearTimeoutSpy).toHaveBeenCalledWith(timerHandle);
    // The original error is still fully reported, not swallowed by the
    // new cleanup logic.
    expect(consoleErrorSpy).toHaveBeenCalled();
    const loggedSomewhere = consoleErrorSpy.mock.calls.some((args) =>
      args.some((arg) => (arg && arg.stack ? arg.stack : String(arg)).includes('simulated: Download failed'))
    );
    expect(loggedSomewhere).toBe(true);
  });
});
