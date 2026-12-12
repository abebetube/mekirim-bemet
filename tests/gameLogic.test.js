import assert from "node:assert/strict";
import { test } from "node:test";
import {
  computeScores,
  computeRoundScores,
  createRoomCode,
  selectQuestionerUid
} from "../src/gameLogic.js";

test("room codes use six cryptographically generated, easy-to-read characters", () => {
  const code = createRoomCode();

  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
});

test("questioner selection preserves central and rotating modes", () => {
  const members = {
    later: { joinedAt: 20 },
    first: { joinedAt: 10 }
  };

  assert.equal(selectQuestionerUid("host", members, 2, "owner"), "owner");
  assert.equal(selectQuestionerUid("rotating", members, 1, "owner"), "first");
  assert.equal(selectQuestionerUid("rotating", members, 2, "owner"), "later");
  assert.equal(selectQuestionerUid("rotating", members, 3, "owner"), "first");
});

test("scores derive from the latest judgment at ten or zero points", () => {
  const scores = computeScores(
    { host: {}, correct: {}, wrong: {} },
    {
      first: { correct: { optionId: "a" }, wrong: { text: "answer" } },
      second: { correct: { text: "revised answer" } }
    },
    {
      first: {
        correct: { isCorrect: true },
        wrong: { isCorrect: false }
      },
      second: {
        correct: { isCorrect: true }
      }
    }
  );

  assert.deepEqual(scores, { host: 0, correct: 20, wrong: 0 });
});

test("round scores show ten points only for submitted answers judged correct", () => {
  const roundScores = computeRoundScores(
    { host: {}, correct: {}, wrong: {}, missing: {} },
    { correct: { text: "answer" }, wrong: { text: "wrong" } },
    {
      correct: { isCorrect: true },
      wrong: { isCorrect: false }
    }
  );

  assert.deepEqual(roundScores, {
    host: 0,
    correct: 10,
    wrong: 0,
    missing: 0
  });
});
