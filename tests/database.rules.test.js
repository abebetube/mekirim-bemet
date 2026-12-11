import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, beforeEach, test } from "node:test";
import { deleteApp, initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, signInAnonymously } from "firebase/auth";
import { get, getDatabase, ref, set, update } from "firebase/database";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment
} from "@firebase/rules-unit-testing";

const projectId = "demo-mekirim-bemet";
const roomId = "MK0001";
const otherRoomId = "MK0002";
const rotatingRoomId = "MK0003";
const closedRoomId = "MK0004";
let testEnv;

function databaseFor(uid) {
  return testEnv.authenticatedContext(uid).database();
}

function roomData({
  ownerUid = "host",
  mode = "host",
  status = "playing",
  joinOpen = true,
  currentRoundId = "choiceRound",
  members = {
    host: { name: "Host", joinedAt: 1 },
    player: { name: "Player", joinedAt: 2 },
    friend: { name: "Friend", joinedAt: 3 }
  },
  rounds = {
    choiceRound: {
      moderatorUid: ownerUid,
      questionerUid: ownerUid,
      phase: "answering",
      createdAt: 1,
      question: {
        text: "Which option?",
        answerType: "choice",
        options: {
          correct: { text: "Correct" },
          wrong: { text: "Wrong" }
        }
      }
    },
    textRound: {
      moderatorUid: ownerUid,
      questionerUid: ownerUid,
      phase: "reveal",
      createdAt: 2,
      question: { text: "Free answer?", answerType: "text" }
    }
  }
} = {}) {
  return {
    metadata: {
      ownerUid,
      mode,
      status,
      joinOpen,
      createdAt: 1,
      ...(currentRoundId ? { currentRoundId } : {})
    },
    members,
    rounds,
    privateAnswerKeys: {
      choiceRound: { correctOptionId: "correct" }
    },
    answers: {
      choiceRound: {
        player: { optionId: "correct", submittedAt: 3 },
        friend: { optionId: "wrong", submittedAt: 4 }
      },
      textRound: {
        player: { text: "A free-form answer", submittedAt: 5 }
      }
    },
    judgments: {
      textRound: {
        player: { isCorrect: false, updatedAt: 6, updatedBy: ownerUid }
      }
    },
    judgmentHistory: {
      textRound: {
        player: {
          first_event: { isCorrect: false, updatedAt: 6, updatedBy: ownerUid }
        }
      }
    }
  };
}

async function seedRooms() {
  await testEnv.withSecurityRulesDisabled(async context => {
    const database = context.database();
    await set(ref(database, `rooms/${roomId}`), roomData());
    await set(ref(database, `rooms/${otherRoomId}`), roomData({
      ownerUid: "otherHost",
      members: { otherHost: { name: "Other", joinedAt: 1 } }
    }));
    await set(ref(database, `rooms/${rotatingRoomId}`), roomData({
      ownerUid: "owner",
      mode: "rotating",
      currentRoundId: null,
      members: {
        owner: { name: "Owner", joinedAt: 1 },
        player: { name: "Player", joinedAt: 2 }
      },
      rounds: {}
    }));
    await set(ref(database, `rooms/${closedRoomId}`), roomData({
      ownerUid: "closedHost",
      status: "finished",
      joinOpen: false,
      members: { closedHost: { name: "Closed", joinedAt: 1 } },
      rounds: {}
    }));
  });
}

before(async () => {
  const emulator = process.env.FIREBASE_DATABASE_EMULATOR_HOST ?? "127.0.0.1:9000";
  const [host, port] = emulator.split(":");
  testEnv = await initializeTestEnvironment({
    projectId,
    database: {
      host,
      port: Number(port),
      rules: await readFile(new URL("../database.rules.json", import.meta.url), "utf8")
    }
  });
});

after(async () => {
  await testEnv?.cleanup();
});

beforeEach(async () => {
  await testEnv.clearDatabase();
  await seedRooms();
});

test("Anonymous Authentication Emulator creates an anonymous user", async () => {
  const app = initializeApp({
    apiKey: "demo-api-key",
    authDomain: `${projectId}.firebaseapp.com`,
    projectId,
    appId: "1:123:web:demo"
  }, `auth-test-${Date.now()}`);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST ?? "127.0.0.1:9099"}`);

  try {
    const credential = await signInAnonymously(auth);
    assert.ok(credential.user.uid);
    assert.equal(credential.user.isAnonymous, true);
  } finally {
    await deleteApp(app);
  }
});

test("participants cannot read answer keys or another room's protected data", async () => {
  const playerDb = databaseFor("player");
  const moderatorDb = databaseFor("host");

  await assertFails(get(ref(playerDb, `rooms/${roomId}/privateAnswerKeys/choiceRound`)));
  await assertSucceeds(get(ref(moderatorDb, `rooms/${roomId}/privateAnswerKeys/choiceRound`)));
  await assertFails(get(ref(playerDb, `rooms/${otherRoomId}/answers/choiceRound/player`)));
  await assertFails(get(ref(playerDb, `rooms/${roomId}`)));
});

test("authenticated anonymous users can create and join rooms with the app schema", async () => {
  const anonymousHostDb = databaseFor("anonymousHost");
  const anonymousPlayerDb = databaseFor("anonymousPlayer");
  const appRoomId = "AB23CD";
  const appRoom = {
    metadata: {
      ownerUid: "anonymousHost",
      mode: "rotating",
      status: "lobby",
      joinOpen: true,
      createdAt: 1
    },
    members: {
      anonymousHost: { name: "Host", joinedAt: 1 }
    }
  };

  const unusedCodeSnapshot = await assertSucceeds(get(ref(anonymousHostDb, "rooms/AB23CD/metadata")));
  assert.equal(unusedCodeSnapshot.exists(), false);
  await assertFails(set(ref(anonymousHostDb, "rooms/AB23CDE"), appRoom));
  await assertSucceeds(set(ref(anonymousHostDb, `rooms/${appRoomId}`), appRoom));
  await assertFails(get(ref(anonymousPlayerDb, `rooms/${appRoomId}`)));
  await assertSucceeds(get(ref(anonymousPlayerDb, `rooms/${appRoomId}/metadata`)));
  await assertSucceeds(set(ref(anonymousPlayerDb, `rooms/${appRoomId}/members/anonymousPlayer`), {
    name: "Player",
    joinedAt: 2
  }));
  await assertSucceeds(get(ref(anonymousPlayerDb, `rooms/${appRoomId}/members`)));
  await assertFails(set(ref(anonymousPlayerDb, `rooms/${appRoomId}/members/anonymousPlayer`), {
    name: "Player",
    joinedAt: 2,
    score: 100
  }));
});

test("answers remain private until final scoring and immutable after submission", async () => {
  const playerDb = databaseFor("player");
  const outsiderDb = databaseFor("outsider");
  const hostDb = databaseFor("host");

  await assertSucceeds(get(ref(playerDb, `rooms/${roomId}/answers/choiceRound/player`)));
  await assertFails(get(ref(playerDb, `rooms/${roomId}/answers/choiceRound/friend`)));
  await assertFails(update(ref(playerDb, `rooms/${roomId}/answers/choiceRound/player`), {
    optionId: "wrong"
  }));
  await assertFails(set(ref(playerDb, `rooms/${roomId}/answers/choiceRound/friend`), {
    optionId: "wrong",
    submittedAt: 7
  }));
  await assertFails(set(ref(playerDb, `rooms/${roomId}/answers/choiceRound/player`), null));

  await assertSucceeds(set(ref(outsiderDb, `rooms/${roomId}/members/outsider`), {
    name: "New player",
    joinedAt: 7
  }));
  await assertSucceeds(set(ref(outsiderDb, `rooms/${roomId}/answers/choiceRound/outsider`), {
    optionId: "correct",
    submittedAt: 8
  }));

  await assertSucceeds(set(ref(hostDb, `rooms/${roomId}/rounds/choiceRound/phase`), "reveal"));
  await assertFails(get(ref(playerDb, `rooms/${roomId}/answers/choiceRound/friend`)));
  await assertSucceeds(set(ref(hostDb, `rooms/${roomId}/judgments/choiceRound/player`), {
    isCorrect: true,
    updatedAt: 9,
    updatedBy: "host"
  }));
  await assertSucceeds(set(ref(hostDb, `rooms/${roomId}/judgments/choiceRound/friend`), {
    isCorrect: false,
    updatedAt: 10,
    updatedBy: "host"
  }));
  await assertSucceeds(set(ref(hostDb, `rooms/${roomId}/judgments/choiceRound/outsider`), {
    isCorrect: true,
    updatedAt: 11,
    updatedBy: "host"
  }));
  await assertFails(get(ref(playerDb, `rooms/${roomId}/judgments/choiceRound/friend`)));
  await assertSucceeds(set(ref(hostDb, `rooms/${roomId}/rounds/choiceRound/phase`), "scored"));
  await assertSucceeds(get(ref(playerDb, `rooms/${roomId}/answers/choiceRound/friend`)));
  await assertSucceeds(get(ref(playerDb, `rooms/${roomId}/judgments/choiceRound/friend`)));
});

test("users cannot alter room ownership, moderation, or cumulative scores", async () => {
  const playerDb = databaseFor("player");
  const hostDb = databaseFor("host");

  await assertFails(set(ref(playerDb, `rooms/${roomId}/metadata/ownerUid`), "player"));
  await assertFails(set(ref(playerDb, `rooms/${roomId}/metadata/status`), "finished"));
  await assertFails(set(ref(playerDb, `rooms/${roomId}/metadata/joinOpen`), false));
  await assertFails(set(ref(playerDb, `rooms/${roomId}/rounds/choiceRound/moderatorUid`), "player"));
  await assertFails(set(ref(playerDb, `rooms/${roomId}/members/player/score`), 999));
  await assertFails(set(ref(hostDb, `rooms/${roomId}/members/player/score`), 999));
  await assertFails(set(ref(hostDb, `rooms/${roomId}/scoreEvents/choiceRound/player`), {
    points: 1000
  }));
});

test("only open rooms accept new members, and joining cannot create a score", async () => {
  const outsiderDb = databaseFor("outsider");

  await assertSucceeds(set(ref(outsiderDb, `rooms/${roomId}/members/outsider`), {
    name: "New player",
    joinedAt: 9
  }));
  await assertFails(set(ref(outsiderDb, `rooms/${roomId}/members/outsider/score`), 10));
  await assertFails(set(ref(outsiderDb, `rooms/${closedRoomId}/members/outsider`), {
    name: "Late player",
    joinedAt: 10
  }));
});

test("only the moderator can record a choice judgment matching the private key", async () => {
  const hostDb = databaseFor("host");
  const playerDb = databaseFor("player");

  await assertSucceeds(set(ref(hostDb, `rooms/${roomId}/rounds/choiceRound/phase`), "reveal"));
  await assertFails(set(ref(hostDb, `rooms/${roomId}/judgments/choiceRound/player`), {
    isCorrect: false,
    updatedAt: 11,
    updatedBy: "host"
  }));
  await assertSucceeds(set(ref(hostDb, `rooms/${roomId}/judgments/choiceRound/player`), {
    isCorrect: true,
    updatedAt: 12,
    updatedBy: "host"
  }));
  await assertFails(update(ref(hostDb, `rooms/${roomId}/judgments/choiceRound/player`), {
    isCorrect: false,
    updatedAt: 13
  }));
  await assertFails(set(ref(playerDb, `rooms/${roomId}/judgments/choiceRound/friend`), {
    isCorrect: false,
    updatedAt: 14,
    updatedBy: "player"
  }));
});

test("free-answer decisions can be corrected; audit entries are append-only and private", async () => {
  const hostDb = databaseFor("host");
  const playerDb = databaseFor("player");
  const currentJudgment = {
    isCorrect: true,
    updatedAt: 15,
    updatedBy: "host"
  };
  const correctionEvent = { ...currentJudgment };
  const correction = update(ref(hostDb, `rooms/${roomId}`), {
    "judgments/textRound/player": currentJudgment,
    "judgmentHistory/textRound/player/correction_event": correctionEvent
  });

  await assertSucceeds(correction);
  await assertSucceeds(get(ref(hostDb, `rooms/${roomId}/judgmentHistory/textRound/player`)));
  await assertFails(get(ref(playerDb, `rooms/${roomId}/judgmentHistory/textRound/player`)));
  await assertFails(update(ref(hostDb, `rooms/${roomId}/judgmentHistory/textRound/player/first_event`), {
    isCorrect: true
  }));
  await assertFails(set(ref(hostDb, `rooms/${roomId}/judgmentHistory/textRound/player/correction_event`), null));
  await assertFails(set(ref(playerDb, `rooms/${roomId}/judgments/textRound/player`), {
    isCorrect: false,
    updatedAt: 16,
    updatedBy: "player"
  }));
});

test("answer keys lock when a round starts, and room IDs cannot be overwritten", async () => {
  const hostDb = databaseFor("host");
  const playerDb = databaseFor("player");

  await assertFails(set(ref(hostDb, `rooms/${roomId}/privateAnswerKeys/choiceRound`), {
    correctOptionId: "wrong"
  }));
  await assertFails(set(ref(playerDb, `rooms/${roomId}`), roomData()));
});

test("rotating rounds keep moderation with the owner and rotate only the questioner", async () => {
  const ownerDb = databaseFor("owner");

  await assertSucceeds(set(ref(ownerDb, `rooms/${rotatingRoomId}/rounds/nextRound`), {
    moderatorUid: "owner",
    questionerUid: "player",
    phase: "setup",
    createdAt: 17
  }));
  await assertFails(set(ref(ownerDb, `rooms/${rotatingRoomId}/rounds/invalidRound`), {
    moderatorUid: "player",
    questionerUid: "player",
    phase: "setup",
    createdAt: 18
  }));
});

test("a host can start a private-key round and participants can submit only their own answer", async () => {
  const hostDb = databaseFor("roundHost");
  const playerDb = databaseFor("roundPlayer");
  const appRoomId = "EF34GH";
  const room = ref(hostDb, `rooms/${appRoomId}`);

  await assertSucceeds(set(room, {
    metadata: {
      ownerUid: "roundHost",
      mode: "rotating",
      status: "lobby",
      joinOpen: true,
      createdAt: 1
    },
    members: {
      roundHost: { name: "Host", joinedAt: 1 },
      roundPlayer: { name: "Player", joinedAt: 2 }
    }
  }));
  await assertSucceeds(set(ref(hostDb, `rooms/${appRoomId}/rounds/round_1`), {
    moderatorUid: "roundHost",
    questionerUid: "roundHost",
    phase: "setup",
    createdAt: 3
  }));
  await assertSucceeds(set(ref(hostDb, `rooms/${appRoomId}/rounds/round_1/question`), {
    text: "Which one?",
    answerType: "choice",
    category: "Custom",
    createdAt: 3,
    options: {
      option_1: { text: "Right" },
      option_2: { text: "Wrong" }
    }
  }));
  await assertSucceeds(set(ref(hostDb, `rooms/${appRoomId}/privateAnswerKeys/round_1`), {
    correctOptionId: "option_1"
  }));
  await assertFails(get(ref(playerDb, `rooms/${appRoomId}/privateAnswerKeys/round_1`)));
  await assertSucceeds(update(room, {
    "metadata/currentRoundId": "round_1",
    "metadata/status": "playing",
    "rounds/round_1/phase": "answering"
  }));
  await assertSucceeds(set(ref(playerDb, `rooms/${appRoomId}/answers/round_1/roundPlayer`), {
    optionId: "option_1",
    submittedAt: 4
  }));
  await assertFails(set(ref(playerDb, `rooms/${appRoomId}/answers/round_1/roundHost`), {
    optionId: "option_1",
    submittedAt: 5
  }));
});
