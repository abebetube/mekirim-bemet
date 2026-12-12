const roomCodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function createRoomCode() {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => roomCodeAlphabet[byte % roomCodeAlphabet.length]).join("");
}

export function selectQuestionerUid(mode, members, roundNumber, ownerUid) {
  if (mode === "host") return ownerUid;

  const orderedMembers = Object.entries(members || {})
    .sort(([uidA, playerA], [uidB, playerB]) =>
      (playerA.joinedAt || 0) - (playerB.joinedAt || 0) || uidA.localeCompare(uidB)
    );

  if (!orderedMembers.length) return null;
  return orderedMembers[(roundNumber - 1) % orderedMembers.length][0];
}

export function computeScores(members, answersByRound, judgmentsByRound) {
  const scores = Object.fromEntries(Object.keys(members || {}).map(uid => [uid, 0]));

  for (const [roundId, roundAnswers] of Object.entries(answersByRound || {})) {
    for (const uid of Object.keys(roundAnswers || {})) {
      scores[uid] ??= 0;
      if (judgmentsByRound?.[roundId]?.[uid]?.isCorrect === true) scores[uid] += 10;
    }
  }

  return scores;
}

export function computeRoundScores(members, roundAnswers, roundJudgments) {
  return Object.fromEntries(
    Object.keys(members || {}).map(uid => [
      uid,
      roundAnswers?.[uid] && roundJudgments?.[uid]?.isCorrect === true ? 10 : 0
    ])
  );
}
