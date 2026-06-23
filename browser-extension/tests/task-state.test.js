const assert = require("node:assert/strict");

global.PhotoRefXAdapter = require("../x-adapter.js");
const storage = {};
const runtimeListeners = [];
const removedListeners = [];
const updatedListeners = [];
let currentTab = null;

global.chrome = {
  runtime: {
    onMessage: { addListener: (listener) => runtimeListeners.push(listener) },
    sendMessage: async () => undefined,
  },
  storage: {
    local: {
      get: async (key) => ({ [key]: storage[key] }),
      set: async (values) => Object.assign(storage, values),
    },
    session: { set: async () => {}, remove: async () => {} },
  },
  tabs: {
    create: async ({ url }) => (currentTab = { id: 9, url, status: "complete" }),
    get: async () => {
      if (!currentTab) throw new Error("missing tab");
      return currentTab;
    },
    update: async (_id, changes) => (currentTab = { ...currentTab, ...changes, status: "complete" }),
    sendMessage: async () => ({ status: "running" }),
    onRemoved: { addListener: (listener) => removedListeners.push(listener) },
    onUpdated: {
      addListener: (listener) => updatedListeners.push(listener),
      removeListener: (listener) => {
        const index = updatedListeners.indexOf(listener);
        if (index >= 0) updatedListeners.splice(index, 1);
      },
    },
  },
};

require("../background.js");

function dispatch(type, payload = undefined, sender = {}) {
  return new Promise((resolve, reject) => {
    const handled = runtimeListeners[0]({ type, payload }, sender, resolve);
    if (!handled) reject(new Error(`unhandled ${type}`));
  });
}

(async () => {
  let response = await dispatch("X_TASK_START", { profileUrl: "https://x.com/demo", limit: 12 });
  assert.equal(response.task.status, "running");
  assert.equal(response.task.limit, 12);
  assert.equal(response.task.version, 1);
  assert.equal(storage.xBatchTask.tabId, 9);

  response = await dispatch("X_TASK_PAUSE");
  assert.equal(response.task.status, "paused");
  response = await dispatch("X_TASK_RESUME");
  assert.equal(response.task.status, "running");

  await removedListeners[0](9);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(storage.xBatchTask.status, "paused");
  assert.match(storage.xBatchTask.message, /页面已关闭/);

  response = await dispatch("X_TASK_CANCEL");
  assert.equal(response.task.status, "canceled");
  console.log("task state tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
