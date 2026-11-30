import assert from "node:assert/strict";
import test from "node:test";

import {
  createOllamaLiveTracker, OLLAMA_LIVE_MAX_THINKING_BYTES,
  parseOllamaLiveRequest, projectOllamaLiveProgress,
} from "../src/ollama-live.mjs";

const idle = { schemaVersion: 1, activeRequests: 0, request: null };

function trackerFixture() {
  let time = 1_000;
  let timerId = 0;
  const timers = new Map();
  const tracker = createOllamaLiveTracker({
    now: () => time,
    setTimer(callback, delay) {
      timers.set(++timerId, { callback, deadline: time + delay });
      return timerId;
    },
    clearTimer: (id) => timers.delete(id),
  });
  return {
    tracker,
    advance(milliseconds) {
      time += milliseconds;
      for (const { callback, deadline } of [...timers.values()]) {
        if (deadline <= time) callback();
      }
    },
    pendingTimers: () => timers.size,
  };
}

test("Ollama progress consent accepts the finite request and rejects ambiguous or oversized JSON", () => {
  for (const showThinking of [true, false]) {
    const payload = { showThinking, schemaVersion: 1 };
    assert.deepEqual(parseOllamaLiveRequest(Buffer.from(JSON.stringify(payload))), payload);
  }
  for (const value of [
    '{"schemaVersion":1,"showThinking":"true"}',
    '{"schemaVersion":1,"showThinking":true,"other":false}',
    '{"schemaVersion":1,"showThinking":false,"showThinking":true}',
    '{"schemaVersion":1,"showThinking":false,"show\\u0054hinking":true}',
    '{"schemaVersion":0,"schemaVersion":1,"showThinking":true}',
    '{"schemaVersion":1,"showThinking":{"enabled":true}}',
    '{"schemaVersion":2,"showThinking":true}',
    '{"showThinking":true}',
    "[]", "null", " ".repeat(256) + '{"schemaVersion":1,"showThinking":true}',
  ]) {
    assert.equal(parseOllamaLiveRequest(Buffer.from(value)), null);
  }
  assert.equal(parseOllamaLiveRequest(Buffer.from([0xff])), null);
});

test("live progress projection validates bounded metrics and requires exact consent to include thinking", () => {
  const request = {
    phase: "thinking", elapsedMs: 1_000, outputTokenEstimate: 3, outputTokensPerSecond: 5.2,
    thinking: "private-thought-canary", thinkingTruncated: false,
  };
  const sample = { schemaVersion: 1, activeRequests: 1, request };
  assert.deepEqual(projectOllamaLiveProgress(sample, { showThinking: true }), sample);
  for (const showThinking of [false, undefined, "true"]) {
    const projected = projectOllamaLiveProgress(sample, { showThinking });
    assert.doesNotMatch(JSON.stringify(projected), /thinkingTruncated|private-thought-canary/u);
  }
  assert.deepEqual(projectOllamaLiveProgress(idle), idle);
  for (const overrides of [
    { phase: "future" }, { elapsedMs: -1 }, { elapsedMs: Infinity },
    { outputTokenEstimate: 0 }, { outputTokenEstimate: undefined },
    { outputTokensPerSecond: 0 }, { outputTokensPerSecond: Infinity },
    { thinking: "💭".repeat(4_097) }, { thinkingTruncated: undefined },
    { model: "private-model-canary" }, { requestId: "private-id-canary" },
  ]) assert.equal(projectOllamaLiveProgress({ ...sample, request: { ...request, ...overrides } }), null);
  assert.equal(projectOllamaLiveProgress({ ...sample, activeRequests: 129 }), null);
  assert.equal(projectOllamaLiveProgress({ ...sample, activeRequests: 0 }), null);
});

test("Ollama activity reports monotonic per-stream estimates and only captures future opt-in thinking", () => {
  const { tracker, advance } = trackerFixture();
  assert.deepEqual(tracker.snapshot(), idle);
  const active = tracker.begin();
  assert.deepEqual(tracker.snapshot().request, { phase: "preparing", elapsedMs: 0 });
  advance(100);
  active.sample({ phase: "thinking", outputBytes: 20, thinkingDelta: "before-opt-in-canary" });
  assert.deepEqual(tracker.snapshot({ showThinking: true }).request, {
    phase: "thinking", elapsedMs: 100, outputTokenEstimate: 5,
  });
  advance(250);
  active.sample({ phase: "responding", outputBytes: 16, thinkingDelta: "allowed-thought" });
  assert.equal(tracker.snapshot({ showThinking: true }).request.outputTokensPerSecond, undefined);
  advance(150);
  active.sample({ phase: "responding", outputBytes: 4 });
  assert.deepEqual(tracker.snapshot({ showThinking: true }).request, {
    phase: "responding", elapsedMs: 500, outputTokenEstimate: 10, outputTokensPerSecond: 12.5,
    thinking: "allowed-thought", thinkingTruncated: false,
  });
  advance(500);
  assert.equal(tracker.snapshot({ showThinking: true }).request.outputTokensPerSecond, 12.5);
  assert.equal(tracker.snapshot({ showThinking: false }).request.thinking, undefined);
  assert.equal(tracker.snapshot({ showThinking: true }).request.thinking, undefined);
  active.sample({ phase: "tool_call", outputBytes: 0 });
  assert.equal(tracker.snapshot().request.phase, "tool_call");
  assert.equal(tracker.snapshot().request.outputTokenEstimate, 10);
  active.finish();
  active.finish();
  assert.deepEqual(tracker.snapshot({ showThinking: true }), idle);
});

test("the UTF-8 thought tail is bounded and cleared on lease expiry, overlapping requests and shutdown", () => {
  const { tracker, advance, pendingTimers } = trackerFixture();
  const first = tracker.begin();
  const firstTail = "head-canary" + "💭a".repeat(7_000);
  const sampleThought = (request, thinkingDelta) => request.sample({
    phase: "thinking", outputBytes: Buffer.byteLength(thinkingDelta), thinkingDelta,
  });
  tracker.snapshot({ showThinking: true });
  sampleThought(first, firstTail);
  const tail = tracker.snapshot({ showThinking: true }).request;
  assert.ok(Buffer.byteLength(tail.thinking) <= OLLAMA_LIVE_MAX_THINKING_BYTES);
  assert.doesNotMatch(tail.thinking, /head-canary|\uFFFD/u);
  assert.ok(tail.thinking.endsWith("💭a"));
  assert.equal(tail.thinkingTruncated, true);
  advance(4_001);
  assert.equal(pendingTimers(), 0);
  assert.equal(tracker.snapshot({ showThinking: true }).request.thinking, undefined);
  sampleThought(first, "first-thought");

  const second = tracker.begin();
  sampleThought(first, "overlapping-canary");
  sampleThought(second, "second-thought");
  const overlapping = tracker.snapshot({ showThinking: true });
  assert.equal(overlapping.activeRequests, 2);
  assert.equal(overlapping.request.thinking, "second-thought");
  assert.equal(overlapping.request.outputTokenEstimate, 4);
  second.finish();
  const restored = tracker.snapshot({ showThinking: true });
  assert.equal(restored.activeRequests, 1);
  assert.equal(restored.request.thinking, undefined);
  assert.equal(restored.request.outputTokenEstimate, Math.round(Buffer.byteLength(firstTail + "first-thoughtoverlapping-canary") / 4));
  tracker.close();
  assert.equal(tracker.begin(), undefined);
  assert.deepEqual(tracker.snapshot({ showThinking: true }), idle);
  assert.equal(pendingTimers(), 0);
});
