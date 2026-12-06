// Separate from the form tests: these need the Firestore emulator, which
// `npm run test:rules` starts (firebase emulators:exec) around this run.
export default {
  test: {
    include: ["rules-tests/**/*.test.mjs"],
    environment: "node",
    testTimeout: 20000,
    fileParallelism: false
  }
};
