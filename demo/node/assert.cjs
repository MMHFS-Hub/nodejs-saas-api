// The libraries call what they get from require("node:assert"), so this file
// has to be in the old module format.
function assert(value, message) {
  if (!value) {
    throw message instanceof Error ? message : new Error(message ?? "Not true");
  }
}
assert.ok = assert;
assert.equal = assert.strictEqual = (a, b, message) =>
  assert(Object.is(a, b), message);
assert.notStrictEqual = (a, b, message) => assert(!Object.is(a, b), message);

module.exports = assert;
