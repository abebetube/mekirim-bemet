import React, { useEffect, useMemo, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import {
  ref, get, set, update, onValue, remove, serverTimestamp
} from "firebase/database";
import { auth, db, ensureAnonymousUser } from "./firebase";

const sampleQuestions = [
  { text: "מה הדבר שהכי משמח אותי ביום רגיל?", options: ["אוכל טוב", "זמן עם חברים", "שקט ומנוחה", "הפתעה קטנה"] },
  { text: "לאן הייתי בוחר/ת לטוס מחר?", options: ["יפן", "איטליה", "יוון", "ניו יורק"] },
  { text: "מה הכי מתאים לי בערב חופשי?", options: ["סרט בבית", "יציאה למסעדה", "מסיבה", "טיול בחוץ"] }
];
const makeCode = () => Math.random().toString(36).slice(2, 7).toUpperCase();
const clean = s => String(s || "").trim().slice(0, 24);
const asArray = o => o ? Object.entries(o).map(([id, value]) => ({ id, ...value })) : [];

export default function App() {
  const [user, setUser] = useState(null);
  const [authError, setAuthError] = useState("");
  const [name, setName] = useState("");
  const [roomCode, setRoomCode] = useState("");
  const [mode, setMode] = useState("rotating");
  const [room, setRoom] = useState(null);
  const [roomId, setRoomId] = useState("");
  const [questionText, setQuestionText] = useState("");
  const [optionsText, setOptionsText] = useState("אפשרות א\nאפשרות ב\nאפשרות ג\nאפשרות ד");
  const [answer, setAnswer] = useState("");
  const [customAnswer, setCustomAnswer] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    ensureAnonymousUser().catch(e => setAuthError(e.message));
    return onAuthStateChanged(auth, setUser);
  }, []);

  useEffect(() => {
    if (!roomId) return;
    return onValue(ref(db, `rooms/${roomId}`), snap => {
      setRoom(snap.exists() ? snap.val() : null);
    }, e => setNotice("שגיאת חיבור: " + e.message));
  }, [roomId]);

  const players = useMemo(() => asArray(room?.players).sort((a,b) => (b.score||0)-(a.score||0)), [room]);
  const isHost = !!(user && room && room.hostUid === user.uid);
  const current = room?.game || {};
  const currentQuestion = current.question || null;
  const myPlayer = room?.players?.[user?.uid];
  const myAnswer = room?.answers?.[current.round]?.[user?.uid];

  async function createRoom() {
    if (!user || !clean(name)) return setNotice("יש להזין כינוי לפני פתיחת חדר.");
    setBusy(true);
    try {
      const code = makeCode();
      const q = sampleQuestions[0];
      await set(ref(db, `rooms/${code}`), {
        hostUid: user.uid, createdAt: Date.now(), status: "lobby", mode,
        players: { [user.uid]: { name: clean(name), score: 0, joinedAt: Date.now() } },
        game: { round: 0, phase: "lobby", question: null, questionerUid: null, revealed: false }
      });
      setRoomId(code); setNotice("החדר נוצר. שתפו את הקוד עם החברים.");
    } catch (e) { setNotice("לא הצלחנו ליצור חדר: " + e.message); }
    finally { setBusy(false); }
  }

  async function joinRoom() {
    if (!user || !clean(name) || !roomCode.trim()) return setNotice("צריך כינוי וקוד חדר.");
    const code = roomCode.trim().toUpperCase();
    setBusy(true);
    try {
      const snap = await get(ref(db, `rooms/${code}`));
      if (!snap.exists()) throw new Error("לא נמצא חדר עם הקוד הזה.");
      if (snap.val().status === "finished") throw new Error("המשחק הסתיים.");
      await set(ref(db, `rooms/${code}/players/${user.uid}`), { name: clean(name), score: 0, joinedAt: Date.now() });
      setRoomId(code); setNotice("הצטרפת לחדר בהצלחה!");
    } catch (e) { setNotice(e.message); }
    finally { setBusy(false); }
  }

  async function startRound() {
    if (!isHost || players.length < 2) return setNotice("צריך לפחות שני משתתפים כדי להתחיל.");
    const round = (current.round || 0) + 1;
    const questioner = room.mode === "rotating" ? players[(round - 1) % players.length] : players.find(p => p.id === room.hostUid);
    const qText = questionText.trim() || sampleQuestions[(round - 1) % sampleQuestions.length].text;
    const opts = optionsText.split("\n").map(s => s.trim()).filter(Boolean).slice(0, 6);
    const question = { text: qText, options: opts.length >= 2 ? opts : [], createdAt: Date.now() };
    try {
      await update(ref(db, `rooms/${roomId}`), {
        status: "playing",
        [`game`]: { round, phase: "answering", question, questionerUid: questioner.id, revealed: false }
      });
      setQuestionText(""); setNotice("הסיבוב התחיל.");
    } catch (e) { setNotice(e.message); }
  }

  async function submitAnswer() {
    if (!user || !roomId || !currentQuestion || myAnswer) return;
    const value = answer || customAnswer.trim();
    if (!value) return setNotice("יש לבחור או לכתוב תשובה.");
    try {
      await set(ref(db, `rooms/${roomId}/answers/${current.round}/${user.uid}`), { value, submittedAt: Date.now() });
      setNotice("התשובה נשלחה. ממתינים לחשיפה.");
    } catch (e) { setNotice("שליחת התשובה נכשלה: " + e.message); }
  }

  async function reveal() {
    if (!isHost) return;
    await update(ref(db, `rooms/${roomId}/game`), { phase: "reveal", revealed: true, correctUids: {} });
  }

  async function markCorrect(uid) {
    if (!isHost || current.phase !== "reveal") return;
    const path = `rooms/${roomId}/game/correctUids/${uid}`;
    if (current.correctUids?.[uid]) await remove(ref(db, path));
    else await set(ref(db, path), true);
  }

  async function award() {
    if (!isHost) return;
    const answers = room.answers?.[current.round] || {};
    const correctUids = current.correctUids || {};
    const qUid = current.questionerUid;
    const updates = {};
    let fooled = 0;
    for (const uid of Object.keys(answers)) {
      if (uid === qUid) continue;
      if (correctUids[uid] === true) updates[`players/${uid}/score`] = (room.players?.[uid]?.score || 0) + 2;
      else fooled++;
    }
    if (qUid) updates[`players/${qUid}/score`] = (room.players?.[qUid]?.score || 0) + fooled;
    updates["game/phase"] = "scored";
    updates["game/revealed"] = true;
    await update(ref(db, `rooms/${roomId}`), updates);
    setNotice("הניקוד עודכן. המארח יכול להתחיל סיבוב נוסף.");
  }

  async function leaveRoom() {
    if (user && roomId) await remove(ref(db, `rooms/${roomId}/players/${user.uid}`)).catch(()=>{});
    setRoomId(""); setRoom(null); setAnswer(""); setCustomAnswer(""); setNotice("");
  }

  if (authError) return <main className="shell"><section className="panel"><h1>מכירים באמת?</h1><p>לא ניתן להתחבר כרגע: {authError}</p></section></main>;

  return <main className="shell">
    <header className="top"><div className="mark">?</div><div><div className="eyebrow">משחק חברתי בזמן אמת</div><h1>מכירים באמת?</h1></div><span className="live"><i/> LIVE</span></header>
    {!roomId ? <section className="panel">
      <p className="lead">מגלים מי באמת מכיר את מי.</p>
      <label>הכינוי שלך<input value={name} onChange={e=>setName(e.target.value)} placeholder="איך יקראו לך במשחק?" maxLength="24"/></label>
      <div className="split">
        <div className="subpanel"><h2>פותחים חדר</h2><p>אתם תהיו המארחים ותוכלו לבחור את מצב המשחק.</p>
          <label>מצב משחק<select value={mode} onChange={e=>setMode(e.target.value)}><option value="rotating">שואל מתחלף</option><option value="host">מנחה מרכזי</option></select></label>
          <button disabled={busy || !user} onClick={createRoom}>יצירת חדר</button>
        </div>
        <div className="subpanel"><h2>מצטרפים לחברים</h2><p>הכניסו את קוד החדר שקיבלתם.</p>
          <label>קוד חדר<input value={roomCode} onChange={e=>setRoomCode(e.target.value.toUpperCase())} placeholder="למשל A7K2P" maxLength="8"/></label>
          <button className="secondary" disabled={busy || !user} onClick={joinRoom}>הצטרפות לחדר</button>
        </div>
      </div>
      <p className="hint">אין צורך בהרשמה. כל שחקן נכנס מהטלפון שלו.</p>
    </section> : !room ? <section className="panel"><h2>החדר לא זמין</h2><button onClick={leaveRoom}>חזרה</button></section> :
    <section className="panel">
      <div className="roomhead"><div><div className="eyebrow">קוד החדר</div><div className="roomcode">{roomId}</div></div><button className="ghost" onClick={()=>navigator.clipboard?.writeText(roomId)}>העתקת קוד</button></div>
      <div className="statusline"><span className="pill">{room.mode === "host" ? "מנחה מרכזי" : "שואל מתחלף"}</span><span>{players.length} משתתפים</span></div>
      <h2>מי בחדר?</h2><div className="players">{players.map(p=><div className="player" key={p.id}><span className="avatar">{p.name.slice(0,1)}</span><span>{p.name}{p.id===room.hostUid ? " · מארח" : ""}</span><b>{p.score||0}</b></div>)}</div>
      {current.phase === "lobby" || current.phase === "scored" ? <>
        {isHost ? <div className="subpanel startbox"><h2>{current.phase==="lobby" ? "מתחילים לשחק" : "מוכנים לסיבוב הבא?"}</h2>
          <label>השאלה לסיבוב הבא<input value={questionText} onChange={e=>setQuestionText(e.target.value)} placeholder="אפשר להשאיר ריק לשאלת ברירת מחדל"/></label>
          <label>אפשרויות תשובה – שורה לכל אפשרות<textarea rows="3" value={optionsText} onChange={e=>setOptionsText(e.target.value)}/></label>
          <button onClick={startRound}>התחלת סיבוב</button>
        </div> : <p className="hint">ממתינים למארח שיתחיל את הסיבוב.</p>}
      </> : <>
        <div className="question"><div className="eyebrow">סיבוב {current.round}</div><h2>{currentQuestion?.text}</h2><p>השואל: {room.players?.[current.questionerUid]?.name || "משתתף"}</p></div>
        {current.phase === "answering" && user.uid !== current.questionerUid && !myAnswer && <div className="answerbox">
          <h3>מה לדעתך התשובה?</h3>
          {currentQuestion?.options?.length ? <div className="options">{currentQuestion.options.map((o,i)=><button key={i} className={answer===o?"chosen":""} onClick={()=>setAnswer(o)}>{o}</button>)}</div> :
          <input value={customAnswer} onChange={e=>setCustomAnswer(e.target.value)} placeholder="כתבו את התשובה שלכם"/>}
          <button onClick={submitAnswer}>שליחת תשובה</button>
        </div>}
        {user.uid === current.questionerUid && <p className="hint">זה הסיבוב שלך. ממתינים לתשובות של החברים.</p>}
        {myAnswer && <p className="success">התשובה שלך התקבלה. ממתינים לחשיפה.</p>}
        {isHost && current.phase === "answering" && <button onClick={reveal}>חשיפת התשובות</button>}
        {current.phase === "reveal" && <div className="subpanel"><h3>התשובות שהתקבלו</h3>
          {Object.entries(room.answers?.[current.round]||{}).map(([uid,a])=><div className="answerrow" key={uid}><span>{room.players?.[uid]?.name || "שחקן"}: <b>{a.value}</b></span>{isHost && uid !== current.questionerUid && <button className={current.correctUids?.[uid] ? "chosenMark" : "markBtn"} onClick={()=>markCorrect(uid)}>{current.correctUids?.[uid] ? "✓ נכון" : "סמן כנכון"}</button>}</div>)}
          {isHost && <><p className="hint">סמן את התשובות הנכונות. כל תשובה נכונה מזכה ב־2 נקודות; השואל מקבל נקודה על כל משתתף שלא ניחש נכון.</p><button onClick={award}>אישור ניקוד וסיום סיבוב</button></>}
        </div>}
        {current.phase === "scored" && <p className="success">הניקוד עודכן!</p>}
      </>}
      <button className="ghost leave" onClick={leaveRoom}>יציאה מהחדר</button>
    </section>}
    {notice && <div className="notice" role="status">{notice}<button onClick={()=>setNotice("")}>×</button></div>}
    <footer>גרסת אבטיפוס · נדרשת הגדרת כללי אבטחה לפני משחק ציבורי</footer>
  </main>;
}
