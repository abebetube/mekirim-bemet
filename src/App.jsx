import React, { useEffect, useMemo, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import {
  get, onValue, push, ref, remove, set, update
} from "firebase/database";
import { auth, db, ensureAnonymousUser } from "./firebase";
import {
  computeRoundScores,
  computeScores,
  createRoomCode,
  selectQuestionerUid
} from "./gameLogic";
import { questionBank, questionCategories } from "./questions";

const clean = value => String(value || "").trim().slice(0, 24);
const roomPath = roomId => `rooms/${roomId}`;
const getAuthErrorMessage = error => {
  if (["auth/operation-not-allowed", "auth/admin-restricted-operation"].includes(error.code)) {
    return "כניסה אנונימית אינה מופעלת בפרויקט Firebase. יש להפעיל Authentication > Sign-in method > Anonymous.";
  }
  return `לא ניתן ליצור משתמש אנונימי: ${error.message}`;
};

export default function App() {
  const [user, setUser] = useState(null);
  const [authError, setAuthError] = useState("");
  const [name, setName] = useState("");
  const [roomCode, setRoomCode] = useState("");
  const [mode, setMode] = useState("rotating");
  const [room, setRoom] = useState(null);
  const [roomId, setRoomId] = useState("");
  const [roomLoaded, setRoomLoaded] = useState(false);
  const [answersByRound, setAnswersByRound] = useState({});
  const [judgmentsByRound, setJudgmentsByRound] = useState({});
  const [questionText, setQuestionText] = useState("");
  const [questionSource, setQuestionSource] = useState("bank");
  const [questionCategory, setQuestionCategory] = useState(questionCategories[0]);
  const [selectedQuestionId, setSelectedQuestionId] = useState(questionBank[0].id);
  const [customAnswerType, setCustomAnswerType] = useState("choice");
  const [correctOptionId, setCorrectOptionId] = useState("option_1");
  const [optionsText, setOptionsText] = useState("אפשרות א\nאפשרות ב\nאפשרות ג\nאפשרות ד");
  const [answer, setAnswer] = useState("");
  const [customAnswer, setCustomAnswer] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    ensureAnonymousUser().catch(error => setAuthError(getAuthErrorMessage(error)));
    return onAuthStateChanged(
      auth,
      currentUser => setUser(currentUser?.isAnonymous ? currentUser : null),
      error => setAuthError(getAuthErrorMessage(error))
    );
  }, []);

  useEffect(() => {
    if (!roomId || !user) return;

    setRoom(null);
    setRoomLoaded(false);
    setAnswersByRound({});
    setJudgmentsByRound({});

    const basePath = roomPath(roomId);
    const onReadError = error => setNotice("שגיאת חיבור: " + error.message);
    const stopMetadata = onValue(ref(db, `${basePath}/metadata`), snapshot => {
      setRoom(previous => ({ ...previous, metadata: snapshot.exists() ? snapshot.val() : null }));
      setRoomLoaded(true);
    }, onReadError);
    const stopMembers = onValue(ref(db, `${basePath}/members`), snapshot => {
      setRoom(previous => ({ ...previous, members: snapshot.val() || {} }));
    }, onReadError);
    const stopRounds = onValue(ref(db, `${basePath}/rounds`), snapshot => {
      setRoom(previous => ({ ...previous, rounds: snapshot.val() || {} }));
    }, onReadError);

    return () => {
      stopMetadata();
      stopMembers();
      stopRounds();
    };
  }, [roomId, user]);

  const metadata = room?.metadata;
  const rounds = room?.rounds || {};
  const isHost = !!(user && metadata && metadata.ownerUid === user.uid);
  const currentRoundId = metadata?.currentRoundId || "";
  const current = rounds[currentRoundId] || { phase: "lobby" };
  const currentQuestion = current.question || null;
  const selectedQuestion = questionBank.find(question => question.id === selectedQuestionId);
  const categoryQuestions = useMemo(
    () => questionBank.filter(question => question.category === questionCategory),
    [questionCategory]
  );
  const scores = useMemo(
    () => computeScores(room?.members, answersByRound, judgmentsByRound),
    [room?.members, answersByRound, judgmentsByRound]
  );
  const players = useMemo(
    () => Object.entries(room?.members || {})
      .map(([id, player]) => ({ id, ...player, score: scores[id] || 0 }))
      .sort((a, b) => b.score - a.score),
    [room?.members, scores]
  );
  const myAnswer = answersByRound[currentRoundId]?.[user?.uid];
  const currentAnswers = answersByRound[currentRoundId] || {};
  const currentJudgments = judgmentsByRound[currentRoundId] || {};
  const currentRoundScores = useMemo(
    () => computeRoundScores(room?.members, currentAnswers, currentJudgments),
    [room?.members, currentAnswers, currentJudgments]
  );
  const nextQuestionerUid = useMemo(() => {
    if (!metadata?.mode || !room?.members) return null;
    const roundNumber = Object.keys(rounds).length + 1;
    return selectQuestionerUid(metadata.mode, room.members, roundNumber, metadata.ownerUid);
  }, [metadata, room?.members, rounds]);

  useEffect(() => {
    if (!roomId || !user || !room?.rounds) return;

    const stops = [];
    for (const [roundId, round] of Object.entries(room.rounds)) {
      if (round.phase === "scored" || (round.phase === "reveal" && isHost)) {
        stops.push(onValue(ref(db, `${roomPath(roomId)}/answers/${roundId}`), snapshot => {
          setAnswersByRound(previous => ({
            ...previous,
            [roundId]: snapshot.val() || {}
          }));
        }, error => setNotice("שגיאת טעינת תשובות: " + error.message)));
        stops.push(onValue(ref(db, `${roomPath(roomId)}/judgments/${roundId}`), snapshot => {
          setJudgmentsByRound(previous => ({
            ...previous,
            [roundId]: snapshot.val() || {}
          }));
        }, error => setNotice("שגיאת טעינת הכרעות: " + error.message)));
      }
    }

    if (current.phase === "answering" && currentRoundId) {
      stops.push(onValue(
        ref(db, `${roomPath(roomId)}/answers/${currentRoundId}/${user.uid}`),
        snapshot => {
          setAnswersByRound(previous => {
            const roundAnswers = { ...(previous[currentRoundId] || {}) };
            if (snapshot.exists()) roundAnswers[user.uid] = snapshot.val();
            else delete roundAnswers[user.uid];
            return { ...previous, [currentRoundId]: roundAnswers };
          });
        },
        error => setNotice("שגיאת טעינת התשובה שלך: " + error.message)
      ));
    }

    return () => stops.forEach(stop => stop());
  }, [roomId, user, room?.rounds, current.phase, currentRoundId, isHost]);

  async function createRoom() {
    if (!user || !clean(name)) return setNotice("יש להזין כינוי לפני פתיחת חדר.");
    setBusy(true);
    try {
      const code = createRoomCode();
      const existingRoom = await get(ref(db, `${roomPath(code)}/metadata`));
      if (existingRoom.exists()) return setNotice("הקוד תפוס, נסו ליצור חדר שוב.");
      const createdAt = Date.now();
      await set(ref(db, roomPath(code)), {
        metadata: {
          ownerUid: user.uid,
          mode,
          status: "lobby",
          joinOpen: true,
          createdAt
        },
        members: {
          [user.uid]: { name: clean(name), joinedAt: createdAt }
        }
      });
      setRoomId(code);
      setNotice("החדר נוצר. שתפו את הקוד עם החברים.");
    } catch (error) {
      setNotice("לא הצלחנו ליצור חדר: " + error.message);
    } finally {
      setBusy(false);
    }
  }

  async function joinRoom() {
    if (!user || !clean(name) || !roomCode.trim()) return setNotice("צריך כינוי וקוד חדר.");
    const code = roomCode.trim().toUpperCase();
    setBusy(true);
    try {
      const metadataSnapshot = await get(ref(db, `${roomPath(code)}/metadata`));
      if (!metadataSnapshot.exists()) throw new Error("לא נמצא חדר עם הקוד הזה.");
      const roomMetadata = metadataSnapshot.val();
      if (roomMetadata.status === "finished" || roomMetadata.joinOpen !== true) {
        throw new Error("החדר אינו פתוח להצטרפות.");
      }
      await set(ref(db, `${roomPath(code)}/members/${user.uid}`), {
        name: clean(name),
        joinedAt: Date.now()
      });
      setRoomId(code);
      setNotice("הצטרפת לחדר בהצלחה!");
    } catch (error) {
      setNotice(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function startRound() {
    if (!isHost || players.length < 2) return setNotice("צריך לפחות שני משתתפים כדי להתחיל.");
    const roundNumber = Object.keys(rounds).length + 1;
    const roundId = `round_${roundNumber}`;
    const questionerUid = selectQuestionerUid(metadata.mode, room.members, roundNumber, metadata.ownerUid);
    const questionTextValue = questionSource === "bank" ? selectedQuestion?.text : questionText.trim();
    const optionTexts = questionSource === "custom" && customAnswerType === "choice"
      ? optionsText.split("\n").map(value => value.trim()).filter(Boolean)
      : [];
    if (!questionTextValue) return setNotice("יש לכתוב שאלה לפני תחילת הסיבוב.");
    if (optionTexts.length && (optionTexts.length < 2 || optionTexts.length > 4)) {
      return setNotice("בשאלה עם בחירה מרובה יש להגדיר בין 2 ל־4 אפשרויות.");
    }

    const options = Object.fromEntries(optionTexts.map((text, index) => [`option_${index + 1}`, { text }]));
    const question = {
      text: questionTextValue,
      answerType: optionTexts.length ? "choice" : "text",
      category: questionSource === "bank" ? selectedQuestion.category : "שאלה אישית",
      createdAt: Date.now(),
      ...(optionTexts.length ? { options } : {})
    };
    if (question.answerType === "choice" && !options[correctOptionId]) {
      return setNotice("יש לבחור את התשובה הנכונה.");
    }

    try {
      await set(ref(db, `${roomPath(roomId)}/rounds/${roundId}`), {
        moderatorUid: metadata.ownerUid,
        questionerUid,
        phase: "setup",
        createdAt: Date.now()
      });
      await set(ref(db, `${roomPath(roomId)}/rounds/${roundId}/question`), question);
      if (question.answerType === "choice") {
        await set(ref(db, `${roomPath(roomId)}/privateAnswerKeys/${roundId}`), {
          correctOptionId
        });
      }
      await update(ref(db, roomPath(roomId)), {
        "metadata/currentRoundId": roundId,
        "metadata/status": "playing",
        [`rounds/${roundId}/phase`]: "answering"
      });
      setQuestionText("");
      setAnswer("");
      setCustomAnswer("");
      setNotice("הסיבוב התחיל.");
    } catch (error) {
      setNotice("לא הצלחנו להתחיל סיבוב: " + error.message);
    }
  }

  async function submitAnswer() {
    if (!user || !roomId || !currentQuestion || myAnswer) return;
    const text = customAnswer.trim();
    if (currentQuestion.answerType === "choice" && !answer) {
      return setNotice("יש לבחור תשובה.");
    }
    if (currentQuestion.answerType === "text" && !text) {
      return setNotice("יש לכתוב תשובה.");
    }
    const submission = {
      submittedAt: Date.now(),
      ...(currentQuestion.answerType === "choice" ? { optionId: answer } : { text })
    };
    try {
      await set(ref(db, `${roomPath(roomId)}/answers/${currentRoundId}/${user.uid}`), submission);
      setAnswer("");
      setCustomAnswer("");
      setNotice("התשובה נשלחה. ממתינים לחשיפה.");
    } catch (error) {
      setNotice("שליחת התשובה נכשלה: " + error.message);
    }
  }

  async function reveal() {
    if (!isHost || current.phase !== "answering") return;
    try {
      await set(ref(db, `${roomPath(roomId)}/rounds/${currentRoundId}/phase`), "reveal");
      if (currentQuestion.answerType === "choice") {
        const [keySnapshot, answersSnapshot] = await Promise.all([
          get(ref(db, `${roomPath(roomId)}/privateAnswerKeys/${currentRoundId}`)),
          get(ref(db, `${roomPath(roomId)}/answers/${currentRoundId}`))
        ]);
        if (!keySnapshot.exists()) throw new Error("לא נמצאה התשובה הנכונה הפרטית.");
        const correctOptionIdValue = keySnapshot.val().correctOptionId;
        const updates = {};
        for (const [uid, submitted] of Object.entries(answersSnapshot.val() || {})) {
          updates[`judgments/${currentRoundId}/${uid}`] = {
            isCorrect: submitted.optionId === correctOptionIdValue,
            updatedAt: Date.now(),
            updatedBy: user.uid
          };
        }
        if (Object.keys(updates).length) await update(ref(db, roomPath(roomId)), updates);
      }
    } catch (error) {
      setNotice("חשיפת התשובות נכשלה: " + error.message);
    }
  }

  async function setJudgment(uid, isCorrect) {
    if (!isHost || currentQuestion?.answerType !== "text" || current.phase !== "reveal") return;
    const previousJudgment = currentJudgments[uid];
    if (previousJudgment?.isCorrect === isCorrect) return;
    const judgment = { isCorrect, updatedAt: Date.now(), updatedBy: user.uid };
    const updates = {
      [`judgments/${currentRoundId}/${uid}`]: judgment
    };
    if (previousJudgment) {
      const historyEvent = push(ref(db, `${roomPath(roomId)}/judgmentHistory/${currentRoundId}/${uid}`));
      if (!historyEvent.key) throw new Error("לא ניתן ליצור מזהה לתיעוד תיקון ההכרעה.");
      updates[`judgmentHistory/${currentRoundId}/${uid}/${historyEvent.key}`] = judgment;
    }
    try {
      await update(ref(db, roomPath(roomId)), updates);
    } catch (error) {
      setNotice("עדכון ההכרעה נכשל: " + error.message);
    }
  }

  async function finishRound() {
    if (!isHost || current.phase !== "reveal") return;
    const answerIds = Object.keys(currentAnswers);
    if (answerIds.some(uid => !currentJudgments[uid])) {
      return setNotice("יש להכריע בכל התשובות לפני סיום הסיבוב.");
    }
    try {
      await set(ref(db, `${roomPath(roomId)}/rounds/${currentRoundId}/phase`), "scored");
      setNotice("הניקוד עודכן: 10 נקודות לתשובה נכונה, 0 לשגויה.");
    } catch (error) {
      setNotice("סיום הסיבוב נכשל: " + error.message);
    }
  }

  async function leaveRoom() {
    try {
      if (user && roomId) await remove(ref(db, `${roomPath(roomId)}/members/${user.uid}`));
      setRoomId("");
      setRoom(null);
      setAnswersByRound({});
      setJudgmentsByRound({});
      setAnswer("");
      setCustomAnswer("");
      setNotice("");
    } catch (error) {
      setNotice("היציאה מהחדר נכשלה: " + error.message);
    }
  }

  if (authError) {
    return <main className="shell"><section className="panel"><h1>מכירים באמת?</h1><p role="alert">{authError}</p></section></main>;
  }

  return <main className="shell">
    <header className="top"><div className="mark">?</div><div><div className="eyebrow">משחק חברתי בזמן אמת</div><h1>מכירים באמת?</h1></div><span className="live"><i/> LIVE</span></header>
    {!roomId ? <section className="panel">
      <p className="lead">מגלים מי באמת מכיר את מי.</p>
      <label>הכינוי שלך<input value={name} onChange={event => setName(event.target.value)} placeholder="איך יקראו לך במשחק?" maxLength="24"/></label>
      <div className="split">
        <div className="subpanel"><h2>פותחים חדר</h2><p>אתם תהיו המארחים ותוכלו לבחור את מצב המשחק.</p>
          <label>מצב משחק<select value={mode} onChange={event => setMode(event.target.value)}><option value="rotating">שואל מתחלף</option><option value="host">מנחה מרכזי</option></select></label>
          <button disabled={busy || !user} onClick={createRoom}>יצירת חדר</button>
        </div>
        <div className="subpanel"><h2>מצטרפים לחברים</h2><p>הכניסו את קוד החדר שקיבלתם.</p>
          <label>קוד חדר<input value={roomCode} onChange={event => setRoomCode(event.target.value.toUpperCase())} placeholder="לדוגמה K7M4PX" maxLength="6"/></label>
          <button className="secondary" disabled={busy || !user} onClick={joinRoom}>הצטרפות לחדר</button>
        </div>
      </div>
      <p className="hint">אין צורך בהרשמה. כל שחקן נכנס מהטלפון שלו.</p>
    </section> : !roomLoaded ? <section className="panel"><p>טוענים את החדר...</p></section> : !metadata ? <section className="panel"><h2>החדר לא זמין</h2><button onClick={leaveRoom}>חזרה</button></section> :
    <section className="panel">
      <div className="roomhead"><div><div className="eyebrow">קוד החדר</div><div className="roomcode">{roomId}</div></div><button className="ghost" onClick={() => navigator.clipboard?.writeText(roomId)}>העתקת קוד</button></div>
      <div className="statusline"><span className="pill">{metadata.mode === "host" ? "מנחה מרכזי" : "שואל מתחלף"}</span><span>{players.length} משתתפים</span></div>
      <h2>מי בחדר?</h2><div className="players">{players.map(player => <div className={`player${current.questionerUid === player.id ? " player-questioner" : ""}`} key={player.id}><span className="avatar">{player.name.slice(0, 1)}</span><span>{player.name}{player.id === metadata.ownerUid ? " · מארח" : ""}{current.questionerUid === player.id ? " · שואל" : ""}</span><b>{player.score}</b></div>)}</div>
      {current.phase === "lobby" || current.phase === "scored" ? <>
        {isHost ? <div className="subpanel startbox"><h2>{current.phase === "lobby" ? "מתחילים לשחק" : "מוכנים לסיבוב הבא?"}</h2>
          {metadata.mode === "rotating" && room.members?.[nextQuestionerUid] && (
            <p className="turn-next">השואל בסיבוב הבא: <b>{room.members[nextQuestionerUid].name}</b></p>
          )}
          <div className="question-source" role="group" aria-label="סוג השאלה">
            <button type="button" className={questionSource === "bank" ? "source-active" : "source-button"} onClick={() => setQuestionSource("bank")}>מאגר שאלות</button>
            <button type="button" className={questionSource === "custom" ? "source-active" : "source-button"} onClick={() => setQuestionSource("custom")}>שאלה משלי</button>
          </div>
          {questionSource === "bank" ? <>
            <label>קטגוריה<select value={questionCategory} onChange={event => {
              const category = event.target.value;
              setQuestionCategory(category);
              setSelectedQuestionId(questionBank.find(question => question.category === category)?.id || "");
            }}>{questionCategories.map(category => <option key={category} value={category}>{category}</option>)}</select></label>
            <label>בחירת שאלה<select value={selectedQuestionId} onChange={event => setSelectedQuestionId(event.target.value)}>{categoryQuestions.map(question => <option key={question.id} value={question.id}>{question.text}</option>)}</select></label>
            <button type="button" className="secondary random-question" onClick={() => {
              const question = questionBank[Math.floor(Math.random() * questionBank.length)];
              setQuestionCategory(question.category);
              setSelectedQuestionId(question.id);
            }}>בחירת שאלה אקראית מכל המאגר</button>
          </> : <>
            <label>השאלה שלך<textarea rows="2" maxLength="240" value={questionText} onChange={event => setQuestionText(event.target.value)} placeholder="כתבו שאלה לקבוצה"/></label>
            <label>סוג התשובה<select value={customAnswerType} onChange={event => setCustomAnswerType(event.target.value)}><option value="choice">בחירה מרובה</option><option value="text">תשובה חופשית</option></select></label>
            {customAnswerType === "choice" && <>
              <label>אפשרויות תשובה – שורה לכל אפשרות (2–4)<textarea rows="4" value={optionsText} onChange={event => setOptionsText(event.target.value)} placeholder={"אפשרות א\nאפשרות ב"}/></label>
              <label>התשובה הנכונה<select value={correctOptionId} onChange={event => setCorrectOptionId(event.target.value)}>
                {optionsText.split("\n").map((option, index) => option.trim() && <option key={index} value={`option_${index + 1}`}>{option.trim()}</option>)}
              </select></label>
            </>}
          </>}
          <button onClick={startRound}>התחלת סיבוב</button>
        </div> : <p className="hint">ממתינים למארח שיתחיל את הסיבוב.</p>}
      </> : <>
        <div className="question"><div className="eyebrow">סיבוב {Object.keys(rounds).indexOf(currentRoundId) + 1}</div><h2>{currentQuestion?.text}</h2><p>השואל: {room.members?.[current.questionerUid]?.name || "משתתף"}</p></div>
        {current.phase === "answering" && user.uid !== current.questionerUid && !myAnswer && <div className="answerbox">
          <h3>מה לדעתך התשובה?</h3>
          {currentQuestion?.answerType === "choice" ? <div className="options">{Object.entries(currentQuestion.options || {}).map(([optionId, option]) => <button key={optionId} className={answer === optionId ? "chosen" : ""} onClick={() => setAnswer(optionId)}>{option.text}</button>)}</div> :
          <textarea rows="2" maxLength="240" value={customAnswer} onChange={event => setCustomAnswer(event.target.value)} placeholder="כתבו את התשובה שלכם"/>}
          <button onClick={submitAnswer}>שליחת תשובה</button>
        </div>}
        {user.uid === current.questionerUid && <p className="hint">זה הסיבוב שלך. ממתינים לתשובות של החברים.</p>}
        {myAnswer && <p className="success">התשובה שלך התקבלה. ממתינים לחשיפה.</p>}
        {isHost && current.phase === "answering" && <button onClick={reveal}>חשיפת התשובות</button>}
        {current.phase === "reveal" && <div className="subpanel"><h3>התשובות שהתקבלו</h3>
          {Object.entries(currentAnswers).map(([uid, submitted]) => {
            const judgment = currentJudgments[uid];
            const answerText = submitted.text || currentQuestion?.options?.[submitted.optionId]?.text || "";
            return <div className="answerrow" key={uid}>
              <span>{room.members?.[uid]?.name || "שחקן"}: <b>{answerText}</b></span>
              {currentQuestion?.answerType === "text" && isHost && <span className="judgment-actions">
                <button className={judgment?.isCorrect === true ? "chosenMark" : "markBtn"} onClick={() => setJudgment(uid, true)}>נכון · 10</button>
                <button className={judgment?.isCorrect === false ? "chosenMark" : "markBtn"} onClick={() => setJudgment(uid, false)}>שגוי · 0</button>
              </span>}
              {currentQuestion?.answerType === "choice" && judgment && <b>{judgment.isCorrect ? "נכון · 10" : "שגוי · 0"}</b>}
            </div>;
          })}
          {isHost && <>
            {currentQuestion?.answerType === "text" && <p className="hint">הכרעה: {Object.keys(currentJudgments).length}/{Object.keys(currentAnswers).length}. תיקון הכרעה נשמר בהיסטוריה.</p>}
            <button disabled={Object.keys(currentAnswers).some(uid => !currentJudgments[uid])} onClick={finishRound}>סיום סיבוב והצגת ניקוד</button>
          </>}
        </div>}
        {current.phase === "scored" && <div className="subpanel round-score">
          <h3>ניקוד הסיבוב</h3>
          {players.map(player => (
            <div className="round-score-row" key={player.id}>
              <span>{player.name}{player.id === current.questionerUid ? " · השואל" : ""}</span>
              <b className={currentRoundScores[player.id] ? "points-earned" : "points-zero"}>
                {currentRoundScores[player.id] ? "+10" : "+0"}
              </b>
            </div>
          ))}
          <p className="success">הניקוד הכללי עודכן בהתאם לתשובות הסיבוב.</p>
        </div>}
      </>}
      <button className="ghost leave" onClick={leaveRoom}>יציאה מהחדר</button>
    </section>}
    {notice && <div className="notice" role="status">{notice}<button onClick={() => setNotice("")}>×</button></div>}
    <footer>משחק אנונימי בזמן אמת · אין צורך בחשבון משתמש</footer>
  </main>;
}
