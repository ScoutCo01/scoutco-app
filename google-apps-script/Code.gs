/**
 * ScoutCo program server.
 *
 * Lives inside your Google Sheet (Extensions → Apps Script). The sheet itself
 * stays private: this script only ever sends a client the program that matches
 * their personal code.
 *
 * Sheet tabs it uses:
 *   Clients:  Code | Name | Program | Active | Message | (Link) | Type | Sessions
 *             Reaction | Reacted on | Reacted to: filled in when a client reacts to their Message in the app.
 *             Change someone's Message and their reaction clears, ready for the new one
 *   Blocks:   Program | Block | Start date   (optional: lets the app open on the current week)
 *   Progress: filled in by the app when clients tick exercises (Home swap column: what they did instead at home)
 *   Feedback: filled in by the app when clients send session comments (you also get an email)
 *   Weights:  filled in by the app when clients type the weight they used on an exercise
 *   Session notes: filled in by the app when you (Clients Type "Coach") write notes after each client
 *   Check-ins: online clients' weekly pulse check. Type your reply in "Reply from Kirst" and it shows in their app
 *   To-do:    your own to-do list (Task | Done | Added | Done on | ID). Type tasks here or add them in the app
 *   Home swaps: Exercise | Home swap | How to do it | Video. What clients can do at home instead (ScoutCo → Set up home swaps)
 *   Profiles: one row per client. Name and Type come from Clients; the client fills in photo, 1RMs, DOB, goals and so on in the app
 *   Coach profile: your own photo and bio (filled in from the Profile tab of your coach app). Clients see it in their app
 *   Lift Club Community: posts, replies and reactions from every client and coach. Tick Hide to take one down
 *   Videos:   videos you send clients from their sessions, and form videos clients send you (files live in the "ScoutCo videos" folder in your Drive)
 *   PBs:      a row each time a client beats their 1RM on back squat, deadlift or bench press (they get a pop-up in the app)
 *   Renewals: a notice before each client's next block. Tick "Send to app" and they see it in their app
 *   Class workouts: Class | Date | Workout | Type | Intensity (members see only these; extra columns stay private). Group class members (Clients Type "Lift Club"
 *               or "Jr Lift Club") see these in their app instead of a program (ScoutCo → Set up group classes)
 *   Class feedback: filled in by the app when class members react to or comment on a week's workout
 *   Agreements: one row per client agreement. Tick "Send to app" and the client signs it in their app (ScoutCo → Set up agreements).
 *               Each signed agreement is also saved as a PDF in the "ScoutCo agreements" folder in your Drive
 *   Nutrition: one row per nutrition questionnaire. Tick "Send to app" and the client fills it in in their app
 *               (ScoutCo → Set up nutrition questionnaire). Their answers, a heads up and the calorie and macro numbers fill in
 *   Settings: Setting | Value (e.g. "Check-in call booking link" for the Book a check-in call button)
 *   Weeks left: built by the script each time the sheet opens (how long each client's program lasts)
 *   Master calendar: built by the script each time the sheet opens. Every client week by week: block and week for
 *               clients on a program, session numbers and current block dates for Lift Club members
 *
 * Monday summary email: ScoutCo menu → "Turn on Monday email" (see sendWeeklySummary below).
 *   Programs: Program | Block | Week | Day | Order | Exercise | Sets | Reps | Load | Tempo | Rest | Notes | Video
 */

var CLIENTS_TAB = "Clients";
var PROGRAMS_TAB = "Programs";
var BLOCKS_TAB = "Blocks";
var WEEKS_LEFT_TAB = "Weeks left";
var PROGRESS_TAB = "Progress";
var FEEDBACK_TAB = "Feedback";
var WEIGHTS_TAB = "Weights";
var WEIGHT_HEADERS = ["Updated", "Client", "Block", "Week", "Session", "Exercise", "Weight", "Key"];
var NOTES_TAB = "Session notes";
var NOTE_HEADERS = ["Updated", "Coach", "Block", "Week", "Day", "Client", "Notes", "Key"];
var PROGRESS_HEADERS = ["Updated", "Client", "Block", "Week", "Session", "Exercise", "Done", "Key"];
var FEEDBACK_HEADERS = ["Received", "Client", "Block", "Week", "Session", "Comment", "ID"];
var BLOCK_HEADERS = ["Program", "Block", "Start date"];
var CHECKINS_TAB = "Check-ins";
var CHECKIN_HEADERS = ["Updated", "Week of", "Client", "Sleep", "Nutrition", "Energy", "Soreness", "Head noise", "Bodyweight", "Note for Kirst", "Reply from Kirst", "Key", "Send call link"];
var CHECKIN_SCORES = [["sleep", "Sleep"], ["nutrition", "Nutrition"], ["energy", "Energy"], ["soreness", "Soreness"], ["head", "Head noise"]];
var TODO_TAB = "To-do";
var TODO_HEADERS = ["Task", "Done", "Added", "Done on", "ID"];
var SETTINGS_TAB = "Settings";
var BOOKING_SETTING = "Check-in call booking link";
var BOOKING_DEFAULT = "https://scoutcobooking.as.me/?appointmentType=99612561"; // Online Coaching: Call

var CLIENT_HEADERS = ["Code", "Name", "Program", "Active", "Message"];
// Clients react to their coach message with one of these. Their pick goes on the Clients tab.
var MESSAGE_REACTIONS = ["👍", "❤️", "💪", "🔥", "🙌"];
var REACTION_HEADERS = ["Reaction", "Reacted on", "Reacted to"];
var PROGRAM_HEADERS = ["Program", "Block", "Week", "Day", "Order", "Exercise", "Sets", "Reps", "Load", "Tempo", "Rest", "Notes", "Video"];

/** Called by the app: ?code=SC-XXXXXX */
function doGet(e) {
  var code = normalise_((e && e.parameter && e.parameter.code) || "");
  if (!code) return json_({ error: "Please enter your code." });

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var clients = readTab_(ss, CLIENTS_TAB);
  var client = null;
  for (var i = 0; i < clients.length; i++) {
    if (normalise_(clients[i].Code) === code) { client = clients[i]; break; }
  }
  if (!client || isOff_(client.Active)) {
    return json_({ error: "That code wasn't recognised. Check it with Kirst." });
  }

  // A team link (Type "Team") is one code shared by a whole team, so it only ever gets the program.
  var team = isTeam_(client.Type);

  // The Lift Club Community tab loads on its own, so the program stays quick to open.
  if (e.parameter.community) return json_(team ? { me: "", posts: [], people: {} } : communityFeed_(ss, code));

  try { recordOpen_(ss, code); } catch (err) { /* the program still loads */ }

  if (team) {
    var teamProgram = String(client.Program || client.Name || "").trim();
    var teamRows = readTab_(ss, PROGRAMS_TAB).filter(function (r) {
      return String(r.Program).trim().toLowerCase() === teamProgram.toLowerCase() && String(r.Exercise).trim() !== "";
    });
    var teamBlocks = addStartDates_(ss, teamProgram, groupBlocks_(teamRows));
    try { addDemoLinks_(teamBlocks); } catch (err) { /* not essential */ }
    return json_({
      client: { name: String(client.Name || ""), message: String(client.Message || ""), type: String(client.Type || ""), sessions: String(client.Sessions || "") },
      program: { name: teamProgram, blocks: teamBlocks },
      coach: safely_(function () { return coachProfile_(ss); }, null),
      settings: {},
      updated: new Date().toISOString()
    });
  }

  // Group class members (Lift Club, Jr Lift Club) get the weekly class workouts instead of a program.
  var inClass = isClass_(client.Type);
  var programName = inClass ? className_(client) : String(client.Program || client.Name || "").trim();
  var rows = inClass ? [] : readTab_(ss, PROGRAMS_TAB).filter(function (r) {
    return String(r.Program).trim().toLowerCase() === programName.toLowerCase() && String(r.Exercise).trim() !== "";
  });

  var blocks = inClass ? [] : addStartDates_(ss, programName, groupBlocks_(rows));
  if (!isCoach_(client.Type) && !inClass) {
    try { addHomeSwaps_(ss, blocks); } catch (err) { /* the program still loads, just without swaps */ }
    try { addDemoLinks_(blocks); } catch (err) { /* not essential */ }
  }

  return json_({
    client: { name: String(client.Name || ""), message: String(client.Message || ""), type: String(client.Type || ""), sessions: String(client.Sessions || ""),
      reaction: reactionFor_(client), reactions: MESSAGE_REACTIONS },
    program: { name: programName, blocks: blocks },
    classWorkouts: inClass ? safely_(function () { return classFor_(ss, client, code); }, { name: programName, weeks: [], reactions: [] }) : undefined,
    weights: weightsFor_(ss, code),
    ticks: ticksFor_(ss, code),
    swaps: swapsFor_(ss, code),
    checkins: isOnline_(client.Type) ? checkinsFor_(ss, code) : [],
    todos: isCoach_(client.Type) ? todosFor_(ss) : undefined,
    pd: isCoach_(client.Type) ? safely_(function () { return pdFor_(ss); }, undefined) : undefined,
    profile: safely_(function () { return isCoach_(client.Type) ? coachProfile_(ss) : profileFor_(ss, code); }, null),
    pbs: isCoach_(client.Type) ? undefined : safely_(function () { return pbsFor_(ss, code); }, []),
    coach: isCoach_(client.Type) ? undefined : safely_(function () { return coachProfile_(ss); }, null),
    clients: isCoach_(client.Type) ? safely_(function () { return clientProfiles_(ss); }, []) : undefined,
    settings: { bookingUrl: setting_(ss, BOOKING_SETTING), pushAppId: setting_(ss, PUSH_APP_SETTING) },
    videos: safely_(function () { return videosFor_(ss, code, isCoach_(client.Type)); }, []),
    agreement: isCoach_(client.Type) ? undefined : safely_(function () { return agreementFor_(ss, client); }, null),
    renewal: isCoach_(client.Type) ? undefined : safely_(function () { return renewalFor_(ss, client); }, null),
    nutrition: isCoach_(client.Type) ? undefined : safely_(function () { return nutritionFor_(ss, client); }, null),
    community: { latest: safely_(function () { return communityLatest_(ss, code); }, 0), me: safely_(function () { return personId_(code, communitySalt_()); }, "") },
    updated: new Date().toISOString()
  });
}

/**
 * Everything this client has logged on the Weights tab, so the app can show "last time"
 * on any phone: { "<block>|<week>|<session>|<n>": { w, ex, wk, at } }.
 */
function weightsFor_(ss, code) {
  var out = {};
  var prefix = code + "|";
  // The coach's session notes come back the same way, so they show on any phone too.
  [WEIGHTS_TAB, NOTES_TAB].forEach(function (name) {
    var sheet = ss.getSheetByName(name);
    if (!sheet || sheet.getLastRow() < 2) return;
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 8).getValues().forEach(function (r) {
      var key = String(r[7]);
      if (key.indexOf(prefix) !== 0) return;
      var at = r[0] instanceof Date ? r[0].getTime() : 0;
      out[key.slice(prefix.length)] = { w: text_(r[6]).replace(/^'/, ""), ex: text_(r[5]), wk: text_(r[3]), at: at };
    });
  });
  return out;
}

/** Every exercise this client has ticked, with when: { "<block>|<week>|<session>|<n>": ms }. */
function ticksFor_(ss, code) {
  var out = {}, prefix = code + "|";
  rowsOf_(ss, PROGRESS_TAB, 8).forEach(function (r) {
    var key = String(r[7]);
    if (key.indexOf(prefix) !== 0 || r[6] !== "✓") return;
    out[key.slice(prefix.length)] = r[0] instanceof Date ? r[0].getTime() : 1;
  });
  return out;
}

/** Ticked exercises this client swapped for home: { "<block>|<week>|<session>|<n>": "<home swap>" }. */
function swapsFor_(ss, code) {
  var out = {}, prefix = code + "|";
  var sheet = ss.getSheetByName(PROGRESS_TAB);
  if (!sheet || sheet.getLastRow() < 2) return out;
  var col = swapCol_(sheet, false);
  if (!col) return out;
  sheet.getRange(2, 1, sheet.getLastRow() - 1, col).getValues().forEach(function (r) {
    var key = String(r[7]), swap = text_(r[col - 1]);
    if (key.indexOf(prefix) === 0 && r[6] === "✓" && swap) out[key.slice(prefix.length)] = swap;
  });
  return out;
}

/** This client's weekly check-ins (newest first), including your replies. */
function checkinsFor_(ss, code) {
  var tz = ss.getSpreadsheetTimeZone(), prefix = code + "|", out = [];
  rowsOf_(ss, CHECKINS_TAB, CHECKIN_HEADERS.length).forEach(function (r) {
    var key = String(r[11]);
    if (key.indexOf(prefix) !== 0) return;
    var c = { week: key.slice(prefix.length), bw: text_(r[8]).replace(/^'/, ""), note: text_(r[9]), reply: text_(r[10]),
      bookCall: isTicked_(r[12]), at: r[0] instanceof Date ? r[0].getTime() : 0 };
    CHECKIN_SCORES.forEach(function (s, i) { c[s[0]] = score_(r[3 + i]); });
    out.push(c);
  });
  out.sort(function (a, b) { return a.week < b.week ? 1 : -1; });
  return out.slice(0, 26);
}

/* ------------------------------------------------------------------ */
/* To-do list (only for the Clients row with Type "Coach").            */
/* ------------------------------------------------------------------ */

function isCoach_(type) { return /\bcoach\b/i.test(String(type || "")); }

/** The To-do tab, created with a tick box column the first time it's needed. */
function todoTab_(ss) {
  var sheet = ss.getSheetByName(TODO_TAB);
  if (sheet) return sheet;
  sheet = ss.insertSheet(TODO_TAB);
  sheet.appendRow(TODO_HEADERS);
  styleHeader_(sheet, TODO_HEADERS.length);
  sheet.getRange("B2:B").setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
  sheet.getRange("C2:D").setNumberFormat("dd/mm/yyyy");
  sheet.setColumnWidth(1, 380);
  sheet.setColumnWidth(5, 120);
  return sheet;
}

/**
 * Where each To-do column is (0-based), found by its heading so it still works if you
 * add or move columns. Any heading that's missing is added on the right.
 */
function todoCols_(sheet) {
  var width = Math.max(sheet.getLastColumn(), 1);
  var h = sheet.getRange(1, 1, 1, width).getDisplayValues()[0].map(function (x) { return String(x).trim().toLowerCase(); });
  var cols = {};
  [["task", "Task"], ["done", "Done"], ["added", "Added"], ["doneOn", "Done on"], ["id", "ID"]].forEach(function (c) {
    var at = h.indexOf(c[1].toLowerCase());
    if (at < 0) {
      at = h.length;
      h.push(c[1].toLowerCase());
      sheet.getRange(1, at + 1).setValue(c[1]).setFontWeight("bold").setBackground("#ede9fe");
    }
    cols[c[0]] = at;
  });
  cols.width = h.length;
  return cols;
}

function isTicked_(v) { return v === true || /^(true|yes|y|x|✓|✔|done)$/i.test(String(v == null ? "" : v).trim()); }
function newTodoId_() { return "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

/**
 * Every task on the To-do tab, in the order they are on the tab. Tasks you typed straight
 * into the sheet get an ID here, so the app can tick them off.
 */
function todosFor_(ss) {
  var sheet = ss.getSheetByName(TODO_TAB);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var lock = LockService.getScriptLock();
  var locked = lock.tryLock(10000);
  try {
    var c = todoCols_(sheet);
    var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, c.width).getValues();
    var out = [];
    values.forEach(function (r, i) {
      var text = text_(r[c.task]);
      if (!text) return;
      var id = text_(r[c.id]);
      if (!id) {
        if (!locked) return; // can't safely give it an ID right now; it shows next time
        id = newTodoId_();
        sheet.getRange(i + 2, c.id + 1).setValue(id);
      }
      out.push({ id: id, text: text, done: isTicked_(r[c.done]),
        at: r[c.added] instanceof Date ? r[c.added].getTime() : 0,
        doneAt: r[c.doneOn] instanceof Date ? r[c.doneOn].getTime() : 0 });
    });
    if (locked) SpreadsheetApp.flush();
    return out;
  } finally {
    if (locked) lock.releaseLock();
  }
}

/** Saves one change from the app: a new task, a tick or untick, or a delete. */
function saveTodo_(todo, ev) {
  var id = String(ev.key || "");
  if (!/^[a-z0-9]{4,40}$/i.test(id)) return;
  var sheet = todo.sheet, c = todo.cols;
  var at = todo.ids.indexOf(id); // index into the sheet's rows (0 = row 1)
  if (ev.del) {
    if (at > 0) {
      // A sheet must keep one row under the headings, so empty the last one instead of deleting it.
      if (sheet.getMaxRows() > 2) sheet.deleteRow(at + 1); else sheet.getRange(at + 1, 1, 1, c.width).clearContent();
      todo.ids.splice(at, 1);
    }
    return;
  }
  var done = !!ev.done;
  if (at > 0) {
    var was = isTicked_(sheet.getRange(at + 1, c.done + 1).getValue());
    if (was !== done) {
      sheet.getRange(at + 1, c.done + 1).setValue(done);
      sheet.getRange(at + 1, c.doneOn + 1).setValue(done ? new Date() : "");
    }
    return;
  }
  var text = clip_(ev.text, 300).trim();
  if (!text) return;
  var row = [];
  for (var i = 0; i < c.width; i++) row.push("");
  row[c.task] = cell_(text);
  row[c.done] = done;
  row[c.added] = new Date();
  row[c.doneOn] = done ? new Date() : "";
  row[c.id] = id;
  sheet.appendRow(row);
  todo.ids.push(id);
}

/**
 * Runs by itself whenever you edit the sheet. On the To-do tab it fills in the
 * Added date when you type a task, and the Done on date when you tick one.
 */
function onEdit(e) {
  try { clearReactionsOnEdit_(e); } catch (err) { /* never stop an edit */ }
  try {
    var sheet = e && e.range && e.range.getSheet();
    if (!sheet || sheet.getName() !== TODO_TAB) return;
    var first = e.range.getRow(), n = e.range.getNumRows();
    if (first + n - 1 < 2) return;
    var c = todoCols_(sheet);
    var start = Math.max(first, 2), count = first + n - start;
    var values = sheet.getRange(start, 1, count, c.width).getValues();
    var editedDone = e.range.getColumn() <= c.done + 1 && c.done + 1 <= e.range.getLastColumn();
    values.forEach(function (r, i) {
      var row = start + i;
      if (text_(r[c.task]) && !(r[c.added] instanceof Date) && text_(r[c.added]) === "") {
        sheet.getRange(row, c.added + 1).setValue(new Date());
      }
      if (editedDone) sheet.getRange(row, c.doneOn + 1).setValue(isTicked_(r[c.done]) ? new Date() : "");
    });
  } catch (err) { /* only fills in dates; never stop an edit */ }
}

function score_(v) { var n = parseInt(v, 10); return n >= 1 && n <= 3 ? n : ""; }
function isOnline_(type) { return /online/i.test(String(type || "")) && !/\bcoach\b/i.test(String(type || "")); }
/** Type "Team": one code shared by a whole team. Read only, so it's left out of everything about individual clients. */
function isTeam_(type) { return /\bteam\b/i.test(String(type || "")) && !isCoach_(type); }

/** A value from the Settings tab (Setting | Value), or "" if it isn't there. */
function setting_(ss, name) {
  var sheet = ss.getSheetByName(SETTINGS_TAB);
  if (!sheet || sheet.getLastRow() < 1) return "";
  var vals = sheet.getRange(1, 1, sheet.getLastRow(), 2).getDisplayValues();
  for (var i = 0; i < vals.length; i++) {
    if (String(vals[i][0]).trim().toLowerCase() === name.toLowerCase()) return String(vals[i][1]).trim();
  }
  return "";
}

/** Puts the time a client opened the app in a "Last opened" column on the Clients tab. */
function recordOpen_(ss, code) {
  // The app can ask for the program twice at once (e.g. opening and refreshing), so take turns.
  // Otherwise both could add a "Last opened" heading and you'd get two columns.
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try {
    var sheet = ss.getSheetByName(CLIENTS_TAB);
    var values = sheet.getDataRange().getDisplayValues();
    var h = values[0].map(function (x) { return String(x).trim().toLowerCase(); });
    var cCode = h.indexOf("code"), cLast = h.indexOf("last opened");
    if (cCode < 0) return;
    if (cLast < 0) {
      cLast = h.length; // first column after everything already in use
      sheet.getRange(1, cLast + 1).setValue("Last opened").setFontWeight("bold").setBackground("#ede9fe");
      sheet.getRange(2, cLast + 1, sheet.getMaxRows() - 1, 1).setNumberFormat("dd/mm/yyyy h:mm am/pm");
    }
    for (var i = 1; i < values.length; i++) {
      if (normalise_(values[i][cCode]) === code) { sheet.getRange(i + 1, cLast + 1).setValue(new Date()); break; }
    }
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

/** Called by the app to save ticks and session comments: POST {code, events: [...]} */
function doPost(e) {
  var body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ error: "Bad request" }); }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  // The online and face-to-face coaching interest forms on the website (no client code).
  if (body.eoi) {
    try { return json_(saveEnquiry_(ss, body.eoi)); }
    catch (err) { return json_({ error: "Something went wrong. Please try again." }); }
  }
  var client = findClient_(ss, normalise_(body.code));
  if (!client) return json_({ error: "That code wasn't recognised." });
  // A team link is shared, so nothing sent with it is saved (the app doesn't send anything anyway).
  if (isTeam_(client.Type)) return json_({ ok: true, saved: (body.events || []).map(function (ev) { return ev && ev.id; }).filter(String) });

  // A piece of a video upload (big, so it skips the queue below).
  if (body.video) {
    try { return json_(handleVideo_(ss, client, body.video)); }
    catch (err) { return json_({ error: "Something went wrong saving the video. Please try again.", retry: true, detail: String(err && err.message || err) }); }
  }

  var events = (body.events || []).slice(0, 200);
  var done = [], comments = [], checkins = [], community = [], posted = [], replies = [], signed = [], nutrition = [], classNotes = [], classCache = {};
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var progress = tab_(ss, PROGRESS_TAB, PROGRESS_HEADERS);
    var feedback = tab_(ss, FEEDBACK_TAB, FEEDBACK_HEADERS);
    var weights = null, wKeys = null, notes = null, nKeys = null, cis = null, cKeys = null, todo = null, pd = null;
    var progSwap = null; // the Home swap column, found the first time it's needed
    var progKeys = progress.getRange(1, 8, Math.max(progress.getLastRow(), 1), 1).getValues().map(function (r) { return String(r[0]); });
    var fbIds = feedback.getRange(1, 7, Math.max(feedback.getLastRow(), 1), 1).getValues().map(function (r) { return String(r[0]); });
    var name = String(client.Name || client.Code);
    events.forEach(function (ev) {
      if (!ev || !ev.id) return;
      if (ev.type === "tick") {
        var key = normalise_(client.Code) + "|" + clip_(ev.key, 300);
        var row = [new Date(), cell_(name), cell_(ev.block), cell_(ev.week), cell_(ev.session), cell_(ev.exercise), ev.done ? "✓" : "", key];
        var at = progKeys.indexOf(key);
        if (at > 0) {
          progress.getRange(at + 1, 1, 1, row.length).setValues([row]);
        } else {
          progress.appendRow(row);
          progKeys.push(key);
          at = progKeys.length - 1;
        }
        // What they did instead at home, if they swapped it (blank for the gym version).
        var swap = clip_(ev.swap, 200).trim();
        if (progSwap === null) progSwap = swapCol_(progress, false);
        if (swap && !progSwap) progSwap = swapCol_(progress, true);
        if (progSwap) progress.getRange(at + 1, progSwap).setValue(cell_(swap));
      } else if (ev.type === "weight") {
        if (!weights) {
          weights = tab_(ss, WEIGHTS_TAB, WEIGHT_HEADERS);
          wKeys = weights.getRange(1, 8, Math.max(weights.getLastRow(), 1), 1).getValues().map(function (r) { return String(r[0]); });
        }
        var wKey = normalise_(client.Code) + "|" + clip_(ev.key, 300);
        var wRow = [new Date(), cell_(name), cell_(ev.block), cell_(ev.week), cell_(ev.session), cell_(ev.exercise), asText_(clip_(ev.weight, 40).trim()), wKey];
        var wAt = wKeys.indexOf(wKey);
        if (wAt > 0) {
          weights.getRange(wAt + 1, 1, 1, wRow.length).setValues([wRow]);
        } else {
          weights.appendRow(wRow);
          wKeys.push(wKey);
        }
      } else if (ev.type === "note") {
        if (!notes) {
          notes = tab_(ss, NOTES_TAB, NOTE_HEADERS);
          nKeys = notes.getRange(1, 8, Math.max(notes.getLastRow(), 1), 1).getValues().map(function (r) { return String(r[0]); });
        }
        var nKey = normalise_(client.Code) + "|" + clip_(ev.key, 300);
        var nRow = [new Date(), cell_(name), cell_(ev.block), cell_(ev.week), cell_(ev.session), cell_(ev.exercise), cell_(clip_(ev.weight, 2000).trim()), nKey];
        var nAt = nKeys.indexOf(nKey);
        if (nAt > 0) {
          notes.getRange(nAt + 1, 1, 1, nRow.length).setValues([nRow]);
        } else {
          notes.appendRow(nRow);
          nKeys.push(nKey);
        }
      } else if (ev.type === "checkin") {
        var weekOf = String(ev.weekOf || "");
        if (/^\d{4}-\d{2}-\d{2}$/.test(weekOf)) {
          if (!cis) {
            cis = tab_(ss, CHECKINS_TAB, CHECKIN_HEADERS);
            cKeys = cis.getRange(1, 12, Math.max(cis.getLastRow(), 1), 1).getValues().map(function (r) { return String(r[0]); });
          }
          var cKey = normalise_(client.Code) + "|" + weekOf;
          var scores = CHECKIN_SCORES.map(function (s) { return score_(ev[s[0]]); });
          var cRow = [new Date(), Utilities.parseDate(weekOf, ss.getSpreadsheetTimeZone(), "yyyy-MM-dd"), cell_(name)]
            .concat(scores, [asText_(clip_(ev.bw, 20).trim()), cell_(clip_(ev.note, 2000).trim())]);
          // One check-in per week: the first one sent for a week is kept, and any later copy is ignored.
          if (cKeys.indexOf(cKey) === -1) {
            cis.appendRow(cRow.concat(["", cKey]));
            cKeys.push(cKey);
            checkins.push({ week: weekOf, scores: scores, bw: clip_(ev.bw, 20).trim(), note: clip_(ev.note, 2000).trim(), updated: false });
          }
        }
      } else if (ev.type === "todo") {
        if (isCoach_(client.Type)) { // only your own coach profile has a to-do list
          if (!todo) {
            var tSheet = todoTab_(ss), tCols = todoCols_(tSheet);
            todo = { sheet: tSheet, cols: tCols,
              ids: tSheet.getRange(1, tCols.id + 1, Math.max(tSheet.getLastRow(), 1), 1).getValues().map(function (r) { return String(r[0]); }) };
          }
          saveTodo_(todo, ev);
        }
      } else if (ev.type === "pd") {
        if (isCoach_(client.Type)) { // the PD log is Kirst's own; clients can't see or add to it
          if (!pd) {
            var pSheet = pdTab_(ss), pCols = pdCols_(pSheet);
            pd = { sheet: pSheet, cols: pCols, tz: ss.getSpreadsheetTimeZone(),
              ids: pSheet.getRange(1, pCols.id + 1, Math.max(pSheet.getLastRow(), 1), 1).getValues().map(function (r) { return String(r[0]); }) };
          }
          savePd_(pd, ev);
        }
      } else if (ev.type === "pdtarget") {
        if (isCoach_(client.Type)) savePdTarget_(ss, ev);
      } else if (ev.type === "profile") {
        if (!isCoach_(client.Type)) saveProfile_(ss, client, ev);
      } else if (ev.type === "coachprofile") {
        if (isCoach_(client.Type)) saveCoachProfile_(ss, client, ev);
      } else if (ev.type === "agreement") {
        if (!isCoach_(client.Type)) { var ag = saveAgreement_(ss, client, ev); if (ag) signed.push(ag); }
      } else if (ev.type === "nutrition") {
        if (!isCoach_(client.Type)) { var nu = saveNutrition_(ss, client, ev); if (nu) nutrition.push(nu); }
      } else if (ev.type === "renewal") {
        if (!isCoach_(client.Type)) saveRenewalSeen_(ss, client, ev);
      } else if (ev.type === "pb") {
        if (!isCoach_(client.Type)) savePb_(ss, client, ev);
      } else if (ev.type === "classreact") {
        var cr = saveClassReaction_(ss, client, ev, classCache);
        if (cr) classNotes.push(cr);
      } else if (ev.type === "msgreact") {
        if (!isCoach_(client.Type)) saveMessageReaction_(ss, client, ev);
      } else if (ev.type === "videoreply" || ev.type === "videohide") {
        var vr = saveVideoEvent_(ss, client, ev);
        if (vr) replies.push(vr);
      } else if (ev.type === "post" || ev.type === "react" || ev.type === "unpost") {
        community.push(ev); // saved together below, in the order they were sent
      } else if (ev.type === "comment") {
        var text = clip_(ev.text, 2000).trim();
        if (text && fbIds.indexOf(String(ev.id)) === -1) {
          feedback.appendRow([new Date(), cell_(name), cell_(ev.block), cell_(ev.week), cell_(ev.session), cell_(text), String(ev.id)]);
          fbIds.push(String(ev.id));
          comments.push(ev);
        }
      }
      done.push(ev.id);
    });
    if (community.length) posted = saveCommunity_(ss, client, community);
  } finally {
    lock.releaseLock();
  }

  if (comments.length) notify_(ss, client, comments);
  if (checkins.length) notifyCheckin_(ss, client, checkins);
  if (classNotes.length) notifyClass_(ss, client, classNotes);
  if (signed.length) notifyAgreement_(ss, signed);
  if (nutrition.length) notifyNutrition_(ss, nutrition);
  if (posted.length) notifyCommunity_(ss, client, posted);
  if (posted.length) safely_(function () { pushCommunity_(ss, client, posted); }, null);
  replies.forEach(function (r) {
    safely_(function () {
      sendPush_(ss, [personId_(r.to, communitySalt_())], "Kirst replied", "Kirst replied to your " + (r.lift ? r.lift.toLowerCase() + " " : "") + "form video. Tap to read it.", "videos");
    }, null);
  });
  return json_({ ok: true, saved: done });
}

/** Emails you when a client sends a comment. */
function notify_(ss, client, comments) {
  try {
    var to = Session.getEffectiveUser().getEmail();
    if (!to) return;
    var lines = comments.map(function (c) {
      return [c.block, c.week, c.session].filter(String).join(" · ") + "\n" + clip_(c.text, 2000);
    });
    MailApp.sendEmail(to, "ScoutCo: comment from " + (client.Name || "a client"),
      lines.join("\n\n") + "\n\nAll comments are on the Feedback tab:\n" + ss.getUrl());
  } catch (err) { /* email is a bonus; the comment is already saved */ }
}

/** Emails you when an online client sends their weekly check-in. */
function notifyCheckin_(ss, client, checkins) {
  try {
    var to = Session.getEffectiveUser().getEmail();
    if (!to) return;
    var lines = checkins.map(function (c) {
      return (c.updated ? "Updated check-in" : "Check-in") + " for the week of " + c.week.split("-").reverse().join("/") + "\n" +
        CHECKIN_SCORES.map(function (s, i) { return s[1] + ": " + (c.scores[i] || "-"); }).join("  |  ") +
        (c.bw ? "\nBodyweight: " + c.bw : "") + (c.note ? "\n\nNote: " + c.note : "");
    });
    MailApp.sendEmail(to, "ScoutCo: check-in from " + (client.Name || "a client"),
      lines.join("\n\n") + "\n\n(1 = bad, 2 = OK, 3 = good)\n\nTo reply, type in the \"Reply from Kirst\" column on the Check-ins tab. " +
      "It shows in their app next time they open it:\n" + ss.getUrl());
  } catch (err) { /* email is a bonus; the check-in is already saved */ }
}

function findClient_(ss, code) {
  if (!code) return null;
  var clients = readTab_(ss, CLIENTS_TAB);
  for (var i = 0; i < clients.length; i++) {
    if (normalise_(clients[i].Code) === code) return isOff_(clients[i].Active) ? null : clients[i];
  }
  return null;
}

/** Gets a tab, creating it with headings if it doesn't exist yet. */
function tab_(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
    styleHeader_(sheet, headers.length);
    sheet.getRange("A2:A").setNumberFormat("dd/mm/yyyy");
  }
  return sheet;
}

function clip_(s, n) { return String(s == null ? "" : s).slice(0, n); }
/** Keeps a weight like "1/2" or "40" exactly as typed (not turned into a date or number). */
function asText_(s) { return s ? "'" + s : ""; }
/** Stops client text being treated as a formula. */
function cell_(s) { s = clip_(s, 2000); return /^[=+\-@]/.test(s) ? "'" + s : s; }

/** Adds each block's start date (yyyy-mm-dd) from the Blocks tab, if there is one. */
function addStartDates_(ss, programName, blocks) {
  var sheet = ss.getSheetByName(BLOCKS_TAB);
  if (!sheet) return blocks;
  var values = sheet.getDataRange().getValues();
  if (values.length < 2) return blocks;
  var h = values[0].map(function (x) { return String(x).trim().toLowerCase(); });
  var cP = h.indexOf("program"), cB = h.indexOf("block"), cS = h.indexOf("start date");
  if (cP < 0 || cB < 0 || cS < 0) return blocks;
  var tz = ss.getSpreadsheetTimeZone();
  var starts = {};
  values.slice(1).forEach(function (r) {
    if (String(r[cP]).trim().toLowerCase() !== programName.toLowerCase()) return;
    var d = toDate_(r[cS]);
    if (d) {
      starts[String(r[cB]).trim().toLowerCase()] = Utilities.formatDate(d, tz, "yyyy-MM-dd");
    }
  });
  blocks.forEach(function (b) {
    var s = starts[String(b.name).toLowerCase()];
    if (s) b.start = s;
  });
  return blocks;
}

/** Groups rows into blocks (Block column; blank = one block), each holding weeks. */
function groupBlocks_(rows) {
  var blocks = [], index = {};
  rows.forEach(function (r) {
    var b = String(r.Block || "").trim();
    if (!(b in index)) { index[b] = blocks.length; blocks.push({ name: b, rows: [] }); }
    blocks[index[b]].rows.push(r);
  });
  return blocks.map(function (b) { return { name: b.name, weeks: group_(b.rows) }; });
}

/** Groups sheet rows into weeks → days → exercises, keeping the sheet's order. */
function group_(rows) {
  var weeks = [], weekIndex = {};
  rows.forEach(function (r, n) {
    var wName = String(r.Week || "Program").trim();
    var dName = String(r.Day || "Session").trim();
    if (!(wName in weekIndex)) { weekIndex[wName] = weeks.length; weeks.push({ name: wName, days: [], _d: {} }); }
    var w = weeks[weekIndex[wName]];
    if (!(dName in w._d)) { w._d[dName] = w.days.length; w.days.push({ name: dName, exercises: [] }); }
    w.days[w._d[dName]].exercises.push({
      _sort: n,
      label: text_(r.Order),
      name: text_(r.Exercise),
      sets: text_(r.Sets),
      reps: text_(r.Reps),
      load: text_(r.Load),
      tempo: text_(r.Tempo),
      rest: text_(r.Rest),
      notes: text_(r.Notes),
      video: text_(r.Video)
    });
  });
  weeks.forEach(function (w) {
    delete w._d;
    w.days.forEach(function (d) {
      d.exercises.sort(function (a, b) {
        var c = String(a.label).localeCompare(String(b.label), undefined, { numeric: true });
        return c !== 0 ? c : a._sort - b._sort;
      });
      d.exercises.forEach(function (x) { delete x._sort; });
    });
  });
  return weeks;
}

function readTab_(ss, name) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) return [];
  var values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return [];
  var headers = values[0].map(function (h) { return String(h).trim(); });
  return values.slice(1).map(function (row) {
    var o = {};
    headers.forEach(function (h, i) { if (h) o[h] = row[i]; });
    return o;
  }).filter(function (o) {
    return Object.keys(o).some(function (k) { return String(o[k]).trim() !== ""; });
  });
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
/** Reads a start date whether the cell holds a real date, a date number, or text like 19/10/2026 or 2026-10-19. */
function toDate_(v) {
  if (Object.prototype.toString.call(v) === "[object Date]") return isNaN(v) ? null : v;
  if (typeof v === "number" && v > 30000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000) + new Date().getTimezoneOffset() * 60000);
  var t = String(v || "").trim(), m;
  if ((m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return new Date(+m[1], +m[2] - 1, +m[3]);
  if ((m = t.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/))) return new Date(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2] - 1, +m[1]);
  if ((m = t.match(/^(?:[a-z]+,?\s+)?(\d{1,2})\s+([a-z]{3})[a-z]*\.?,?\s+(\d{4})$/i))) {
    var mon = "janfebmaraprmayjunjulaugsepoctnovdec".indexOf(m[2].toLowerCase()) / 3;
    if (mon >= 0 && mon % 1 === 0) return new Date(+m[3], mon, +m[1]);
  }
  return null;
}
function normalise_(s) { return String(s || "").trim().toUpperCase(); }
function text_(v) { return v == null ? "" : String(v).trim(); }
function isOff_(v) { var s = String(v || "").trim().toLowerCase(); return s === "no" || s === "n" || s === "false" || s === "off"; }

/* ------------------------------------------------------------------ */
/* Sheet helpers: a ScoutCo menu in the sheet, plus one-time setup.     */
/* ------------------------------------------------------------------ */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("ScoutCo")
    .addItem("Set up tabs", "setupSheets")
    .addItem("Add a new client", "addClient")
    .addItem("Update weeks left", "updateWeeksLeft")
    .addItem("Update master calendar", "updateMasterCalendar")
    .addItem("Set up online clients", "setupOnline")
    .addItem("Set up to-do list", "setupTodo")
    .addItem("Set up PD log", "setupPd")
    .addItem("Set up home swaps", "setupHomeSwaps")
    .addItem("Set up client profiles", "setupProfiles")
    .addItem("Set up Lift Club Community", "setupCommunity")
    .addItem("Set up push notifications", "setupPush")
    .addItem("Send me a test notification", "testPush")
    .addItem("Set up videos", "setupVideos")
    .addItem("Set up agreements", "setupAgreements")
    .addItem("Set up group classes", "setupClasses")
    .addItem("Set up nutrition questionnaire", "setupNutrition")
    .addItem("Recalculate nutrition numbers", "recalcNutrition")
    .addSeparator()
    .addItem("Send weekly summary now", "sendWeeklySummaryNow")
    .addItem("Turn on Monday email", "turnOnWeeklyEmail")
    .addItem("Turn off Monday email", "turnOffWeeklyEmail")
    .addItem("Turn on check-in reminders", "turnOnCheckinReminders")
    .addItem("Turn off check-in reminders", "turnOffCheckinReminders")
    .addToUi();
  try { formatDates_(); } catch (err) { /* not essential */ }
  // The "Send call link" tick boxes on Check-ins (added once).
  try { callLinkCol_(SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CHECKINS_TAB)); } catch (err) { /* not essential */ }
  // Reaction | Reacted on | Reacted to columns on Clients, so you can see who has seen their message.
  try { reactionCols_(SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CLIENTS_TAB), true); } catch (err) { /* not essential */ }
  try { updateWeeksLeft(true); } catch (err) { /* the menu item still works */ }
  try { updateMasterCalendar(true); } catch (err) { /* the menu item still works */ }
  // New exercises on Programs get a suggested home swap (only once the Home swaps tab is set up).
  try { var ss = SpreadsheetApp.getActiveSpreadsheet(); if (ss.getSheetByName(SWAPS_TAB)) syncHomeSwaps_(ss); } catch (err) { /* not essential */ }
  // New clients get a row on Profiles, and names and types stay in step with the Clients tab.
  try { var ss2 = SpreadsheetApp.getActiveSpreadsheet(); if (ss2.getSheetByName(PROFILES_TAB)) syncProfiles_(ss2); } catch (err) { /* not essential */ }
  // Draft renewal notices for anyone whose next block starts within 4 weeks.
  try { renewalsDue_(SpreadsheetApp.getActiveSpreadsheet()); } catch (err) { /* not essential */ }
}

/** Shows the dates on Progress and Feedback as dd/mm/yyyy (new rows pick this up too). */
function formatDates_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  [PROGRESS_TAB, FEEDBACK_TAB, WEIGHTS_TAB, CHECKINS_TAB, PB_TAB].forEach(function (name) {
    var sheet = ss.getSheetByName(name);
    if (sheet) sheet.getRange("A2:A").setNumberFormat("dd/mm/yyyy");
  });
  var ci = ss.getSheetByName(CHECKINS_TAB);
  if (ci) ci.getRange("B2:B").setNumberFormat("dd/mm/yyyy");
}

/* ------------------------------------------------------------------ */
/* Weeks left: when each client's written program runs out.            */
/* ------------------------------------------------------------------ */

/**
 * Rebuilds the "Weeks left" tab: one row per active client showing their
 * current block and week, how many written weeks they have left (counting
 * this week), and the date their last written week finishes.
 * Works it out from the Blocks tab start dates, so nothing needs ticking.
 */
function updateWeeksLeft(quiet) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var tz = ss.getSpreadsheetTimeZone();
  var rows = weeksLeftRows_(ss);

  var sheet = ss.getSheetByName(WEEKS_LEFT_TAB) || ss.insertSheet(WEEKS_LEFT_TAB);
  sheet.clear();
  var headers = ["Client", "Now on", "Week", "Weeks left", "Last week ends", "Heads up", "Last opened app"];
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  styleHeader_(sheet, headers.length);
  if (rows.length) {
    var range = sheet.getRange(2, 1, rows.length, headers.length);
    range.setValues(rows.map(function (r) { return r.cells; }));
    sheet.getRange(2, 5, rows.length, 1).setNumberFormat("ddd d mmm yyyy");
    sheet.getRange(2, 4, rows.length, 1).setHorizontalAlignment("center");
    rows.forEach(function (r, i) {
      var colour = r.left < 0 ? "#f3f4f6" : r.left === 0 ? "#fecaca" : r.left <= 2 ? "#fde68a" : null;
      if (colour) sheet.getRange(i + 2, 1, 1, headers.length).setBackground(colour);
    });
  }
  sheet.getRange(rows.length + 3, 1).setValue("Updated " + Utilities.formatDate(new Date(), tz, "EEE d MMM, h:mm a") +
    ". Counts from the Blocks tab start dates and the weeks on the Programs tab. Weeks left includes this week.")
    .setFontColor("#6b7280").setFontStyle("italic");
  sheet.setColumnWidth(1, 180);
  sheet.setColumnWidth(2, 130);
  sheet.setColumnWidth(5, 150);
  sheet.setColumnWidth(6, 320);
  sheet.setColumnWidth(7, 160);
  if (!quiet) { ss.setActiveSheet(sheet); }
}

/**
 * Works out, for each active client, their current block and week and how many written
 * weeks they have left. Each row: { code, name, left, now, week, lastDay, cells }.
 * left is -2 when their program can't be worked out yet (cells explain why).
 */
function weeksLeftRows_(ss) {
  var tz = ss.getSpreadsheetTimeZone();
  var DAY = 24 * 60 * 60 * 1000;
  var fromDayNo = function (n) { var d = new Date(n * DAY); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
  var today = dayNo_(new Date(), tz);

  var rows = [];
  clientPlans_(ss).forEach(function (p) {
    var name = p.name, code = p.code;
    var opened = String(p.client["Last opened"] || "").trim() || "Not yet";
    if (p.error) { rows.push({ code: code, name: name, left: -2, cells: [name, "", "", "", "", p.error, opened] }); return; }
    var blocks = p.blocks;

    var lastEnd = Math.max.apply(null, blocks.map(function (b) { return b.end; }));
    var current = null;
    blocks.forEach(function (b) { if (today >= b.start && today < b.end) current = b; });
    var firstStart = Math.min.apply(null, blocks.map(function (b) { return b.start; }));

    var nowText = "", weekText = "";
    if (current) {
      nowText = current.name || "Program";
      weekText = "Week " + (Math.floor((today - current.start) / 7) + 1) + " of " + current.weeks;
    } else if (today < firstStart) {
      nowText = "Starts " + Utilities.formatDate(fromDayNo(firstStart), tz, "d MMM");
    } else if (today >= lastEnd) {
      nowText = "Finished";
    } else {
      nowText = "Between blocks";
    }

    var left = Math.max(0, Math.ceil((lastEnd - Math.max(today, firstStart)) / 7));
    var status = left === 0 ? "Program has run out" : left <= 2 ? "Write next block now" : "";
    var notes = [status];
    if (p.undated.length) notes.push("No start date for " + p.undated.join(", ") + " (worked out from the blocks around it)");
    rows.push({ code: code, name: name, left: left, now: nowText, week: weekText, lastDay: fromDayNo(lastEnd - 1),
      notStarted: today < firstStart, cells: [name, nowText, weekText, left, fromDayNo(lastEnd - 1), notes.filter(String).join(". "), opened] });
  });

  rows.sort(function (a, b) { return a.left - b.left; });
  // Put "no program yet" rows last.
  rows = rows.filter(function (r) { return r.left >= 0; }).concat(rows.filter(function (r) { return r.left < 0; }));

  return rows;
}

/** A date as a whole day number (days since 1 Jan 1970) in the sheet's time zone, so weeks line up whatever the clock says. */
function dayNo_(d, tz) {
  return Math.round(Date.parse(Utilities.formatDate(d, tz, "yyyy-MM-dd") + "T00:00:00Z") / (24 * 60 * 60 * 1000));
}

/**
 * Every active client with a written program (not class members; your Coach schedule is included),
 * with their blocks laid out on the calendar from the Blocks tab start dates.
 * Each: { client, code, name, type, error, undated, blocks: [{ name, start, end, weeks, weekNames }] }.
 * start and end are day numbers (end is the day after the block finishes). error explains
 * why the dates can't be worked out yet, and then blocks is empty.
 */
function clientPlans_(ss) {
  var tz = ss.getSpreadsheetTimeZone();

  // Weeks written per program and block, in the order they appear on the Programs tab.
  var programs = {};
  readTab_(ss, PROGRAMS_TAB).forEach(function (r) {
    if (String(r.Exercise).trim() === "") return;
    var p = String(r.Program).trim().toLowerCase();
    var b = String(r.Block || "").trim();
    var prog = programs[p] || (programs[p] = { order: [], weeks: {} });
    if (!(b in prog.weeks)) { prog.order.push(b); prog.weeks[b] = {}; }
    prog.weeks[b][String(r.Week || "Program").trim()] = true;
  });

  // Start dates from the Blocks tab. Also remembers rows whose date couldn't be read.
  var starts = {}, badDates = {}, blockNames = {};
  var bSheet = ss.getSheetByName(BLOCKS_TAB);
  var bVals = bSheet ? bSheet.getDataRange().getValues() : [];
  var hasBlockHeaders = false;
  if (bVals.length) {
    var h = bVals[0].map(function (x) { return String(x).trim().toLowerCase(); });
    var cP = h.indexOf("program"), cB = h.indexOf("block"), cS = h.indexOf("start date");
    hasBlockHeaders = cP >= 0 && cB >= 0 && cS >= 0;
    if (hasBlockHeaders) {
      bVals.slice(1).forEach(function (r) {
        var p = String(r[cP]).trim().toLowerCase(), b = String(r[cB]).trim().toLowerCase();
        if (!p) return;
        (blockNames[p] = blockNames[p] || []).push(String(r[cB]).trim());
        var d = toDate_(r[cS]);
        if (d) starts[p + "|" + b] = dayNo_(d, tz);
        else if (String(r[cS]).trim() !== "") badDates[p + "|" + b] = String(r[cS]).trim();
      });
    }
  }

  var out = [];
  readTab_(ss, CLIENTS_TAB).forEach(function (c) {
    if (isOff_(c.Active) || String(c.Code).trim() === "") return;
    if (isClass_(c.Type)) return; // group class members have no written program
    var plan = { client: c, code: normalise_(c.Code), name: String(c.Name || "").trim(), type: String(c.Type || "").trim(),
      error: "", undated: [], blocks: [] };
    out.push(plan);
    var progName = String(c.Program || c.Name || "").trim();
    var key = progName.toLowerCase();
    var prog = programs[key];
    if (!prog) { plan.error = "No exercises on the Programs tab for \"" + progName + "\" yet"; return; }

    // Lay the blocks out on the calendar. A block with no start date follows on from the one
    // before it (or, if it comes first, finishes the day before the next dated block starts).
    var list = prog.order.map(function (b) {
      var weekNames = Object.keys(prog.weeks[b]);
      return { name: b, weeks: weekNames.length, weekNames: weekNames, start: starts[key + "|" + b.toLowerCase()] };
    });
    plan.undated = list.filter(function (b) { return b.start == null; }).map(function (b) { return b.name || "(no block name)"; });
    for (var i = 1; i < list.length; i++) {
      if (list[i].start == null && list[i - 1].start != null) list[i].start = list[i - 1].start + list[i - 1].weeks * 7;
    }
    for (var j = list.length - 2; j >= 0; j--) {
      if (list[j].start == null && list[j + 1].start != null) list[j].start = list[j + 1].start - list[j].weeks * 7;
    }
    plan.blocks = list.filter(function (b) { return b.start != null; });
    plan.blocks.forEach(function (b) { b.end = b.start + b.weeks * 7; });

    if (!plan.blocks.length) {
      var bad = prog.order.filter(function (b) { return badDates[key + "|" + b.toLowerCase()]; });
      if (!hasBlockHeaders) plan.error = "The Blocks tab needs the headings Program, Block, Start date in row 1";
      else if (bad.length) plan.error = "The start date for " + bad[0] + " (\"" + badDates[key + "|" + bad[0].toLowerCase()] + "\") isn't being read as a date. Retype it like 19/10/2026";
      else if (blockNames[key]) plan.error = "Block names don't match. Programs tab has: " + prog.order.join(", ") + ". Blocks tab has: " + blockNames[key].join(", ");
      else plan.error = "No rows on the Blocks tab with \"" + progName + "\" in the Program column (it must match the Programs tab exactly)";
    }
  });
  return out;
}

/* ------------------------------------------------------------------ */
/* Master calendar: everyone on one tab, week by week.                  */
/* ------------------------------------------------------------------ */

var MASTER_TAB = "Master calendar";
var MASTER_WEEKS_BACK = 4;      // weeks shown before this week
var MASTER_WEEKS_AHEAD_MIN = 12; // always show at least this many weeks ahead
var MASTER_WEEKS_AHEAD_MAX = 30; // and never more than this
var CLASS_BLOCK_SESSIONS = 12;   // group classes run in blocks of 12 sessions
// One colour per block, so you can see where each block starts and stops.
var MASTER_BLOCK_COLOURS = ["#dcfce7", "#dbeafe", "#fef3c7", "#fce7f3", "#ede9fe", "#cffafe"];
var MASTER_GREEN = "#5E9E34";

/**
 * A class's sessions from the Class workouts tab, split into blocks of 12 sessions
 * ("NO CLASS THIS WEEK" rows don't count towards the 12, but are kept as breaks).
 * Each block: { number, start, end (day numbers, end = last class date), sessions: [day numbers], breaks: [day numbers] }.
 */
function classBlocks_(ss, className) {
  var tz = ss.getSpreadsheetTimeZone(), blocks = [], cur = null, pendingBreaks = [];
  classWorkouts_(ss, className).forEach(function (w) {
    var day = dayNo_(toDate_(w.start), tz);
    if (w.noClass) { pendingBreaks.push(day); return; }
    if (!cur || cur.sessions.length >= CLASS_BLOCK_SESSIONS) {
      cur = { number: blocks.length + 1, sessions: [], breaks: [] };
      blocks.push(cur);
      pendingBreaks = []; // a break before a block's first class belongs to the gap between blocks
    }
    cur.breaks = cur.breaks.concat(pendingBreaks);
    pendingBreaks = [];
    if (cur.sessions.indexOf(day) < 0) cur.sessions.push(day);
  });
  blocks.forEach(function (b) { b.start = b.sessions[0]; b.end = b.sessions[b.sessions.length - 1]; });
  return blocks;
}

/** The block that's on now, else the next one coming up, else the last one that finished. */
function currentClassBlock_(blocks, today) {
  var now = blocks.filter(function (b) { return today >= b.start && today <= b.end + 6; })[0];
  return now || blocks.filter(function (b) { return b.start > today; })[0] || blocks[blocks.length - 1] || null;
}

/** "Block 2" → "B2". "Preseason GPP" → "GPP" (a short capitals word tells blocks apart). Anything else keeps its first few letters. */
function blockShort_(name, i) {
  var m = String(name || "").match(/(\d+)/);
  if (/^\s*block/i.test(name) && m) return "B" + m[1];
  if (!String(name || "").trim()) return "B" + (i + 1);
  var caps = String(name).match(/\b[A-Z]{2,5}\d*\b/);
  if (caps) return caps[0];
  return String(name).trim().slice(0, 8);
}

/** "Week 4 — Deload" → "W4". Falls back to the week's place in the block. */
function weekShort_(name, i) {
  var m = String(name || "").match(/week\s*(\d+)/i);
  return "W" + (m ? m[1] : i + 1);
}

/**
 * Rebuilds the "Master calendar" tab: one row per client and one column per week (Monday).
 * Top section: clients on a program, each week showing their block and week (B2 W3).
 * Bottom section: Lift Club and Jr Lift Club members, each week showing the session number,
 * with the current block's dates. Built from Clients, Programs, Blocks and Class workouts.
 */
function updateMasterCalendar(quiet) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var tz = ss.getSpreadsheetTimeZone();
  var DAY = 24 * 60 * 60 * 1000;
  var fromDayNo = function (n) { var d = new Date(n * DAY); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
  var fmt = function (n, f) { return Utilities.formatDate(fromDayNo(n), tz, f); };
  var today = dayNo_(new Date(), tz);
  var thisMonday = today - ((fromDayNo(today).getDay() + 6) % 7);

  // ---- Gather the clients on a program ----
  // Your own Coach schedule isn't a client, so it stays off the calendar.
  // Anyone with no program yet (or dates that can't be worked out) goes to the bottom.
  var plans = clientPlans_(ss).filter(function (p) { return !isCoach_(p.type); }).sort(function (a, b) {
    return (a.error ? 1 : 0) - (b.error ? 1 : 0) || a.name.localeCompare(b.name);
  });

  // ---- Gather the class members, grouped by class ----
  var classes = [], byClass = {};
  CLASS_NAMES.forEach(function (n) { byClass[classKey_(n)] = { name: n, members: [] }; classes.push(byClass[classKey_(n)]); });
  readTab_(ss, CLIENTS_TAB).forEach(function (c) {
    if (isOff_(c.Active) || String(c.Code).trim() === "" || !isClass_(c.Type)) return;
    var n = className_(c), k = classKey_(n);
    if (!byClass[k]) { byClass[k] = { name: n, members: [] }; classes.push(byClass[k]); }
    byClass[k].members.push(String(c.Name || "").trim());
  });
  classes.forEach(function (cl) {
    cl.members.sort(function (a, b) { return a.localeCompare(b); });
    cl.blocks = safely_(function () { return classBlocks_(ss, cl.name); }, []);
    cl.current = currentClassBlock_(cl.blocks, today);
  });
  classes = classes.filter(function (cl) { return cl.members.length || cl.blocks.length; });

  // ---- Which weeks to show: a few weeks back, then on until everything written has finished ----
  var lastDay = today;
  plans.forEach(function (p) { p.blocks.forEach(function (b) { lastDay = Math.max(lastDay, b.end - 1); }); });
  classes.forEach(function (cl) { cl.blocks.forEach(function (b) { lastDay = Math.max(lastDay, b.end); }); });
  var ahead = Math.ceil((lastDay - thisMonday + 1) / 7) + 1;
  ahead = Math.min(MASTER_WEEKS_AHEAD_MAX, Math.max(MASTER_WEEKS_AHEAD_MIN, ahead));
  var mondays = [];
  for (var w = -MASTER_WEEKS_BACK; w < ahead; w++) mondays.push(thisMonday + w * 7);
  var nowCol = MASTER_WEEKS_BACK; // index of this week in mondays
  var FIXED = 4, width = FIXED + mondays.length;

  var values = [], bgs = [], fonts = [], weights = [], styles = [], bands = [];
  var blankRow = function (bg) {
    values.push(new Array(width).fill(""));
    bgs.push(new Array(width).fill(bg || null));
    fonts.push(new Array(width).fill("#111111"));
    weights.push(new Array(width).fill("normal"));
    styles.push(new Array(width).fill("normal"));
    return values.length - 1;
  };
  var band = function (labels) {
    var r = blankRow(MASTER_GREEN);
    labels.forEach(function (l, i) { values[r][i] = l; });
    for (var i = 0; i < width; i++) { fonts[r][i] = "#ffffff"; weights[r][i] = "bold"; }
    for (var j = 0; j < mondays.length; j++) values[r][FIXED + j] = fmt(mondays[j], "d MMM");
    bands.push(r);
    return r;
  };

  // Row 1: title. Row 2: the week starting dates (stays at the top when you scroll).
  var r0 = blankRow();
  values[r0][0] = "ScoutCo master calendar";
  values[r0][2] = "Updated " + Utilities.formatDate(new Date(), tz, "EEE d MMM, h:mm a") + ". Rebuilds each time the sheet opens, or ScoutCo → Update master calendar.";
  fonts[r0][2] = "#6b7280"; styles[r0][2] = "italic";
  weights[r0][0] = "bold";
  var r1 = blankRow("#111111");
  values[r1][0] = "Week starting (Monday)";
  for (var k = 0; k < width; k++) { fonts[r1][k] = "#ffffff"; weights[r1][k] = "bold"; }
  mondays.forEach(function (m, j) { values[r1][FIXED + j] = fmt(m, "EEE d MMM"); });
  bgs[r1][FIXED + nowCol] = MASTER_GREEN;
  values[r1][FIXED + nowCol] = "THIS WEEK " + fmt(mondays[nowCol], "d MMM");

  // ---- Section 1: clients on a program ----
  blankRow();
  band(["On a program", "Type", "Now on", "Program ends"]);
  if (!plans.length) { var e1 = blankRow(); values[e1][0] = "No active clients with a program yet."; styles[e1][0] = "italic"; }
  plans.forEach(function (p) {
    var r = blankRow();
    values[r][0] = p.name;
    values[r][1] = p.type;
    weights[r][0] = "bold";
    if (p.error) {
      values[r][2] = p.error;
      fonts[r][2] = "#b91c1c"; styles[r][2] = "italic";
      return;
    }
    var lastEnd = Math.max.apply(null, p.blocks.map(function (b) { return b.end; }));
    var firstStart = Math.min.apply(null, p.blocks.map(function (b) { return b.start; }));
    var cur = p.blocks.filter(function (b) { return today >= b.start && today < b.end; })[0];
    values[r][2] = cur ? (cur.name || "Program") + " · Week " + (Math.floor((today - cur.start) / 7) + 1) + " of " + cur.weeks
      : today < firstStart ? "Starts " + fmt(firstStart, "d MMM")
      : today >= lastEnd ? "Program has run out" : "Between blocks";
    values[r][3] = fmt(lastEnd - 1, "EEE d MMM yyyy");
    var weeksLeft = Math.ceil((lastEnd - Math.max(today, firstStart)) / 7);
    if (weeksLeft <= 0) { bgs[r][2] = "#fecaca"; bgs[r][3] = "#fecaca"; }
    else if (weeksLeft <= 2) { bgs[r][2] = "#fde68a"; bgs[r][3] = "#fde68a"; }

    mondays.forEach(function (m, j) {
      // Look at the middle of each week, so a block that starts on any weekday lands in the right column.
      var mid = m + 3;
      p.blocks.forEach(function (b, bi) {
        if (mid < b.start || mid >= b.end) return;
        var wi = Math.floor((mid - b.start) / 7);
        var c = FIXED + j;
        values[r][c] = blockShort_(b.name, bi) + " " + weekShort_(b.weekNames[wi], wi);
        bgs[r][c] = MASTER_BLOCK_COLOURS[bi % MASTER_BLOCK_COLOURS.length];
        if (/deload/i.test(b.weekNames[wi] || "")) values[r][c] += " ↓";
        if (b.end === lastEnd && wi === b.weeks - 1) { fonts[r][c] = "#b91c1c"; weights[r][c] = "bold"; }
      });
    });
  });

  // ---- Section 2: Lift Club members ----
  blankRow();
  band(["Lift Club members", "Class", "Current block", "Session"]);
  if (!classes.length) { var e2 = blankRow(); values[e2][0] = "No Lift Club members yet (Clients Type \"Lift Club\" or \"Jr Lift Club\")."; styles[e2][0] = "italic"; }
  classes.forEach(function (cl) {
    var cur = cl.current;
    var blockText = "", sessionText = "";
    if (!cur) {
      blockText = "No classes on the Class workouts tab yet";
    } else {
      blockText = "Block " + cur.number + ": " + fmt(cur.start, "EEE d MMM") + " to " + fmt(cur.end, "d MMM yyyy");
      var done = cur.sessions.filter(function (d) { return d <= today; }).length;
      sessionText = done === 0 ? "Starts " + fmt(cur.start, "d MMM")
        : done >= cur.sessions.length && today > cur.end ? "Block finished"
        : "Session " + done + " of " + cur.sessions.length;
      if (cur.sessions.length < CLASS_BLOCK_SESSIONS) sessionText += " (only " + cur.sessions.length + " written)";
    }
    // A heading row for the class, then one row per member.
    var h = blankRow("#f3f4f6");
    values[h][0] = cl.name + " (" + plural_(cl.members.length, "member") + ")";
    values[h][2] = blockText;
    values[h][3] = sessionText;
    weights[h][0] = "bold"; weights[h][2] = "bold";
    if (!cur) { fonts[h][2] = "#b91c1c"; styles[h][2] = "italic"; }
    if (cur && cur.breaks.length) {
      var nb = blankRow("#f3f4f6");
      values[nb][2] = "No class: " + cur.breaks.map(function (d) { return fmt(d, "d MMM"); }).join(", ");
      fonts[nb][2] = "#6b7280"; styles[nb][2] = "italic";
    }
    var rowsFor = cl.members.length ? cl.members : ["(no members yet)"];
    rowsFor.forEach(function (member) {
      var r = blankRow();
      values[r][0] = member;
      values[r][1] = cl.name;
      if (cur) { values[r][2] = "Block " + cur.number + " ends " + fmt(cur.end, "d MMM"); values[r][3] = sessionText; }
      mondays.forEach(function (m, j) {
        var c = FIXED + j;
        cl.blocks.forEach(function (b, bi) {
          b.sessions.forEach(function (d, si) {
            if (d >= m && d < m + 7) {
              values[r][c] = (values[r][c] ? values[r][c] + ", " : "") + "S" + (si + 1);
              bgs[r][c] = MASTER_BLOCK_COLOURS[(b.number - 1) % MASTER_BLOCK_COLOURS.length];
              if (si === b.sessions.length - 1) { fonts[r][c] = "#b91c1c"; weights[r][c] = "bold"; }
            }
          });
          b.breaks.forEach(function (d) {
            if (d >= m && d < m + 7 && !values[r][c]) { values[r][c] = "No class"; bgs[r][c] = "#e5e7eb"; fonts[r][c] = "#6b7280"; styles[r][c] = "italic"; }
          });
        });
      });
    });
  });

  // ---- Key ----
  blankRow();
  var key1 = blankRow(); values[key1][0] = "How to read it";
  weights[key1][0] = "bold";
  [
    "On a program: B2 W3 = Block 2, Week 3. ↓ = deload week. Each block has its own colour. Red = the last written week, so the next block needs writing.",
    "Now on and Program ends turn yellow with 2 weeks or less left, and red once the program has run out.",
    "Lift Club: S5 = session 5 of the block. A block is " + CLASS_BLOCK_SESSIONS + " sessions from the Class workouts tab (NO CLASS THIS WEEK rows don't count). Red = the last session of the block.",
    "Dates come from the Blocks tab (programs) and the Class workouts tab (classes). Change those, not this tab: this tab is rebuilt from scratch."
  ].forEach(function (t) { var r = blankRow(); values[r][0] = t; fonts[r][0] = "#4b5563"; });

  // This-week column stands out all the way down.
  for (var row = 2; row < values.length - 6; row++) {
    if (bands.indexOf(row) >= 0) continue;
    weights[row][FIXED + nowCol] = "bold";
    if (!bgs[row][FIXED + nowCol]) bgs[row][FIXED + nowCol] = "#f0fdf4";
  }

  // ---- Write it all in one go ----
  var sheet = ss.getSheetByName(MASTER_TAB) || ss.insertSheet(MASTER_TAB);
  sheet.clear();
  sheet.setFrozenRows(0); sheet.setFrozenColumns(0);
  if (sheet.getMaxColumns() < width) sheet.insertColumnsAfter(sheet.getMaxColumns(), width - sheet.getMaxColumns());
  var all = sheet.getRange(1, 1, values.length, width);
  all.setNumberFormat("@");
  all.setValues(values).setBackgrounds(bgs).setFontColors(fonts).setFontWeights(weights).setFontStyles(styles)
    .setVerticalAlignment("middle").setFontFamily("Arial").setFontSize(10);
  sheet.getRange(1, FIXED + 1, values.length, mondays.length).setHorizontalAlignment("center");
  sheet.getRange(1, 1).setFontSize(14);
  sheet.getRange(2, FIXED + 1, 1, mondays.length).setWrap(true);
  sheet.setColumnWidth(1, 170);
  sheet.setColumnWidth(2, 110);
  sheet.setColumnWidth(3, 250);
  sheet.setColumnWidth(4, 150);
  for (var cw = FIXED + 1; cw <= width; cw++) sheet.setColumnWidth(cw, 74);
  sheet.setRowHeight(2, 36);
  sheet.setFrozenRows(2);
  sheet.setFrozenColumns(1);
  if (!quiet) ss.setActiveSheet(sheet);
}

/* ------------------------------------------------------------------ */
/* Monday summary email: who trained, who's gone quiet, who to rebook.  */
/* ------------------------------------------------------------------ */

/** Run by the Monday trigger. */
function sendWeeklySummary() { sendSummary_(); }

/** ScoutCo menu → Send weekly summary now. */
function sendWeeklySummaryNow() {
  var to = sendSummary_();
  SpreadsheetApp.getUi().alert(to ? "Sent! Check your email (" + to + ")." : "Couldn't find your email address to send to.");
}

/** ScoutCo menu → Turn on Monday email. Safe to run again: it never makes two. */
function turnOnWeeklyEmail() {
  removeWeeklyTriggers_();
  var tz = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
  ScriptApp.newTrigger("sendWeeklySummary").timeBased()
    .onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(7).inTimezone(tz).create();
  SpreadsheetApp.getUi().alert("Done! You'll get a summary email every Monday at about 7am.\n\n" +
    "To see one straight away, choose ScoutCo → Send weekly summary now.");
}

/** ScoutCo menu → Turn off Monday email. */
function turnOffWeeklyEmail() {
  var n = removeWeeklyTriggers_();
  SpreadsheetApp.getUi().alert(n ? "The Monday email is turned off." : "The Monday email wasn't turned on.");
}

function removeWeeklyTriggers_() {
  var n = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "sendWeeklySummary") { ScriptApp.deleteTrigger(t); n++; }
  });
  return n;
}

/** Builds and sends the summary of the last 7 days. Returns the address it went to. */
function sendSummary_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var tz = ss.getSpreadsheetTimeZone();
  var now = new Date();
  var since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  var fmt = function (d) { return Utilities.formatDate(d, tz, "EEE d MMM"); };

  var clients = readTab_(ss, CLIENTS_TAB).filter(function (c) {
    // Your own Coach schedule isn't a client, so it stays out of the summary.
    return !isOff_(c.Active) && String(c.Code).trim() !== "" && !/\bcoach\b/i.test(String(c.Type || "")) && !isTeam_(c.Type);
  });
  var plan = {};
  try { weeksLeftRows_(ss).forEach(function (r) { plan[r.code] = r; }); } catch (err) { /* summary still useful */ }

  var stats = {};
  clients.forEach(function (c) {
    stats[normalise_(c.Code)] = { sessions: {}, ticks: 0, home: 0, lastTick: null, weights: [], comments: 0, checkin: null };
  });
  var codeOf = function (key) { return normalise_(String(key).split("|")[0]); };

  var progSheet = ss.getSheetByName(PROGRESS_TAB);
  var homeCol = progSheet ? swapCol_(progSheet, false) : 0;
  rowsOf_(ss, PROGRESS_TAB, Math.max(8, homeCol)).forEach(function (r) {
    var st = stats[codeOf(r[7])];
    if (!st || r[6] !== "✓" || !(r[0] instanceof Date)) return;
    if (!st.lastTick || r[0] > st.lastTick) st.lastTick = r[0];
    if (r[0] >= since) {
      st.ticks++;
      st.sessions[[r[2], r[3], r[4]].join("|")] = true;
      if (homeCol && text_(r[homeCol - 1])) st.home++;
    }
  });
  rowsOf_(ss, WEIGHTS_TAB, 8).forEach(function (r) {
    var st = stats[codeOf(r[7])];
    var w = text_(r[6]).replace(/^'/, "");
    if (st && w && r[0] instanceof Date && r[0] >= since) st.weights.push({ ex: text_(r[5]), w: w, at: r[0] });
  });
  var byName = {};
  clients.forEach(function (c) { byName[String(c.Name || c.Code).trim().toLowerCase()] = stats[normalise_(c.Code)]; });
  rowsOf_(ss, FEEDBACK_TAB, 7).forEach(function (r) {
    var st = byName[String(r[1]).replace(/^'/, "").trim().toLowerCase()];
    if (st && r[0] instanceof Date && r[0] >= since) st.comments++;
  });

  // Online clients' check-ins from the last 7 days (the latest one per client).
  rowsOf_(ss, CHECKINS_TAB, CHECKIN_HEADERS.length).forEach(function (r) {
    var st = stats[codeOf(r[11])];
    if (!st || !(r[0] instanceof Date) || r[0] < since) return;
    if (!st.checkin || r[0] > st.checkin.at) {
      st.checkin = { at: r[0], scores: CHECKIN_SCORES.map(function (s, i) { return score_(r[3 + i]); }),
        bw: text_(r[8]).replace(/^'/, ""), note: text_(r[9]), reply: text_(r[10]) };
    }
  });

  // PBs in the last 7 days, and birthdays in the next 7.
  var celebrate = { pbs: [], birthdays: [] };
  try {
    var clientName = {};
    clients.forEach(function (c) { clientName[normalise_(c.Code)] = String(c.Name || c.Code).trim(); });
    rowsOf_(ss, PB_TAB, PB_HEADERS.length).forEach(function (r) {
      var nm = clientName[normalise_(r[7])];
      if (nm && r[0] instanceof Date && r[0] >= since) {
        celebrate.pbs.push(nm + ": " + text_(r[2]) + " " + text_(r[3]) + " kg" + (text_(r[4]) ? " (up from " + text_(r[4]) + " kg)" : ""));
      }
    });
    birthdaysSoon_(ss, 7).forEach(function (b) {
      if (clientName[b.code]) celebrate.birthdays.push(clientName[b.code] + ": " + Utilities.formatDate(b.date, tz, "EEEE d MMM") + (b.age ? " (turning " + b.age + ")" : ""));
    });
  } catch (err) { /* summary still useful */ }

  // Face to face and online clients each get their own section.
  var groups = [
    { title: "Face to face clients", online: false, quiet: [], rebook: [], setup: [], table: [] },
    { title: "Online clients", online: true, quiet: [], rebook: [], setup: [], table: [], noCheckin: [], reply: [], low: [] }
  ];
  clients.forEach(function (c) {
    if (isClass_(c.Type)) return; // group class members are in the class feedback list instead
    var code = normalise_(c.Code), st = stats[code], p = plan[code] || {};
    var g = groups[isOnline_(c.Type) ? 1 : 0];
    var name = String(c.Name || c.Code).trim();
    var sessions = Object.keys(st.sessions).length;
    var opened = String(c["Last opened"] || "").trim();
    if (!sessions && !p.notStarted && p.left !== 0) {
      g.quiet.push(name + ": " + (st.lastTick ? "last ticked a session " + fmt(st.lastTick) : "hasn't ticked anything yet") +
        (opened ? ", last opened the app " + opened : ", hasn't opened the app yet"));
    }
    if (p.left === 0) g.rebook.push(name + ": program has run out");
    else if (p.left > 0 && p.left <= 2) g.rebook.push(name + ": " + p.left + " week" + (p.left === 1 ? "" : "s") + " left (last week ends " + fmt(p.lastDay) + ")");
    if (p.left != null && p.left < 0) g.setup.push(name + ": " + p.cells[5]);
    st.weights.sort(function (a, b) { return a.at - b.at; });
    var seen = {}, lifts = [];
    st.weights.forEach(function (x) { seen[x.ex.toLowerCase()] = x; });
    Object.keys(seen).forEach(function (k) { lifts.push(seen[k].ex + " " + seen[k].w); });
    var ci = st.checkin, pulse = "";
    if (g.online) {
      if (!ci) {
        g.noCheckin.push(name);
      } else {
        pulse = CHECKIN_SCORES.map(function (s, i) { return s[1] + " " + (ci.scores[i] || "-"); }).join(", ") + (ci.bw ? ", " + ci.bw : "");
        if (!ci.reply) g.reply.push(name + (ci.note ? ': "' + clip_(ci.note, 200) + '"' : ": no note, scores only"));
        var lows = CHECKIN_SCORES.filter(function (s, i) { return ci.scores[i] === 1; }).map(function (s) { return s[1]; });
        if (lows.length) g.low.push(name + ": " + lows.join(", "));
      }
    }
    g.table.push({ name: name, now: [p.now, p.week].filter(Boolean).join(", "), sessions: sessions,
      ticks: st.ticks, home: st.home,
      comments: st.comments, lifts: lifts, opened: opened || "Not yet", pulse: pulse || (g.online ? "No check-in" : "") });
  });
  groups = groups.filter(function (g) { return g.table.length; });
  groups.forEach(function (g) { g.table.sort(function (a, b) { return a.sessions - b.sessions || a.name.localeCompare(b.name); }); });

  var renewals = [];
  try {
    renewals = renewalsDue_(ss).map(function (r) {
      return r.name + ": next block starts " + fmt(r.start) + ", send by " + fmt(r.sendBy) + (r.sendBy < now ? " (due now)" : "");
    });
  } catch (err) { /* summary still useful */ }

  var classFeedback = [];
  try { classFeedback = classFeedbackSummary_(ss, since); } catch (err) { /* summary still useful */ }

  var count = function (k) { return groups.reduce(function (n, g) { return n + (g[k] ? g[k].length : 0); }, 0); };
  var to = Session.getEffectiveUser().getEmail();
  if (!to) return "";
  var subject = "ScoutCo weekly summary, " + fmt(now) +
    (renewals.length ? " · " + renewals.length + " renewal" + (renewals.length === 1 ? "" : "s") + " to send" : "") +
    (count("quiet") ? " · " + count("quiet") + " to check in with" : "") +
    (count("rebook") ? " · " + count("rebook") + " to rebook" : "") +
    (count("reply") ? " · " + count("reply") + " check-in" + (count("reply") === 1 ? "" : "s") + " to reply to" : "") +
    (celebrate.pbs.length ? " · " + plural_(celebrate.pbs.length, "PB") : "") +
    (celebrate.birthdays.length ? " · " + plural_(celebrate.birthdays.length, "birthday") : "");

  var h = function (t) { return String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); };
  var list = function (title, why, items, colour) {
    if (!items || !items.length) return "";
    return '<h3 style="margin:18px 0 4px;color:' + colour + '">' + h(title) + "</h3>" +
      '<div style="color:#6b7280;margin-bottom:6px">' + h(why) + "</div><ul style=\"margin:0;padding-left:20px\">" +
      items.map(function (i) { return "<li style=\"margin:3px 0\">" + h(i) + "</li>"; }).join("") + "</ul>";
  };
  var cell = 'style="padding:6px 8px;border-bottom:1px solid #e5e7eb;vertical-align:top"';
  var section = function (g) {
    var heads = ["Client", "Now on", "Sessions", "Exercises ticked", "Comments", "Weights logged"].concat(g.online ? ["Check-in (1 bad, 3 good)"] : [], ["Last opened app"]);
    var empty = !g.quiet.length && !g.rebook.length && !g.setup.length && !(g.reply || []).length && !(g.noCheckin || []).length && !(g.low || []).length;
    return '<h2 style="margin:30px 0 4px;padding-bottom:6px;border-bottom:2px solid #8b5cf6">' + h(g.title) + " (" + g.table.length + ")</h2>" +
      list("Check in with", "No sessions ticked in the last 7 days.", g.quiet, "#b91c1c") +
      list("Low scores on their check-in", "Scored 1 (bad) on these.", g.low, "#b91c1c") +
      list("Check-ins waiting for your reply", "Type your reply on the Check-ins tab and it shows in their app.", g.reply, "#7c3aed") +
      list("No check-in this week", "Haven't sent their weekly pulse check in the last 7 days.", g.noCheckin, "#b45309") +
      list("Book their next block", "2 weeks or less left in their written program.", g.rebook, "#b45309") +
      list("Needs setting up", "The app can't work out their program yet.", g.setup, "#6b7280") +
      (empty ? "<p><b>Everyone trained" + (g.online ? ", checked in" : "") + " and nobody is running out. Nice!</b></p>" : "") +
      '<h3 style="margin:18px 0 6px">Last 7 days</h3>' +
      '<table style="border-collapse:collapse;width:100%;font-size:13px"><tr style="background:#ede9fe;text-align:left">' +
      heads.map(function (t) { return "<th " + cell + ">" + h(t) + "</th>"; }).join("") + "</tr>" +
      g.table.map(function (r) {
        return "<tr>" + [r.name, r.now, r.sessions, r.ticks + (r.home ? " (" + r.home + " swapped for home)" : ""), r.comments, r.lifts.join(", ") || ""].concat(g.online ? [r.pulse] : [], [r.opened]).map(function (v) {
          return "<td " + cell + ">" + h(v) + "</td>";
        }).join("") + "</tr>";
      }).join("") + "</table>";
  };
  var html = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#111827;max-width:760px">' +
    "<p>Here's how your clients went from " + h(fmt(since)) + " to " + h(fmt(now)) + ".</p>" +
    list("📋 Renewal notices to send", "A draft is ready on the Renewals tab. Check the time, price and payment, then tick Send to app.", renewals, "#7c3aed") +
    list("🏆 PBs this week", "New 1RMs logged in the app.", celebrate.pbs, "#047857") +
    list("🎂 Birthdays coming up", "In the next 7 days (from the Profiles tab).", celebrate.birthdays, "#7c3aed") +
    groups.map(section).join("") +
    list("💬 Group class feedback", "Reactions and comments on class workouts in the last 7 days (Class feedback tab).", classFeedback, "#7c3aed") +
    '<p style="margin-top:22px"><a href="' + h(ss.getUrl()) + '">Open the ScoutCo sheet</a> for every tick, comment, weight and check-in.</p>' +
    '<p style="color:#9ca3af;font-size:12px">Clients whose Type on the Clients tab says "Online" are in the online section. ' +
    "Sent every Monday. To stop it: ScoutCo menu → Turn off Monday email.</p></div>";

  var block = function (title, items) { return items && items.length ? title + "\n- " + items.join("\n- ") + "\n\n" : ""; };
  var text = "ScoutCo weekly summary, " + fmt(since) + " to " + fmt(now) + "\n\n" +
    block("RENEWAL NOTICES TO SEND (drafts are on the Renewals tab: check, then tick Send to app)", renewals) +
    block("PBS THIS WEEK", celebrate.pbs) + block("BIRTHDAYS COMING UP", celebrate.birthdays) +
    groups.map(function (g) {
      return "===== " + g.title.toUpperCase() + " (" + g.table.length + ") =====\n\n" +
        block("CHECK IN WITH (no sessions in 7 days)", g.quiet) +
        block("LOW SCORES ON THEIR CHECK-IN", g.low) +
        block("CHECK-INS WAITING FOR YOUR REPLY", g.reply) +
        block("NO CHECK-IN THIS WEEK", g.noCheckin) +
        block("BOOK THEIR NEXT BLOCK (2 weeks or less left)", g.rebook) +
        block("NEEDS SETTING UP", g.setup) +
        "LAST 7 DAYS\n" + g.table.map(function (r) {
          return "- " + r.name + ": " + plural_(r.sessions, "session") + ", " + plural_(r.ticks, "exercise") + (r.home ? " (" + r.home + " swapped for home)" : "") + ", " + plural_(r.comments, "comment") +
            (r.lifts.length ? ". Weights: " + r.lifts.join(", ") : "") + (g.online ? ". Check-in: " + r.pulse : "");
        }).join("\n") + "\n\n";
    }).join("") + block("GROUP CLASS FEEDBACK", classFeedback) + ss.getUrl();

  MailApp.sendEmail({ to: to, subject: subject, body: text, htmlBody: html });
  return to;
}

/* ------------------------------------------------------------------ */
/* Home swaps: a minimal-equipment version of an exercise for days a   */
/* client can't get to the gym. Squats, deadlifts and bench press stay */
/* gym only.                                                           */
/* ------------------------------------------------------------------ */

var SWAPS_TAB = "Home swaps";
var SWAP_HEADERS = ["Exercise", "Home swap", "How to do it", "Video"];
var NO_SWAP = "No swap";

/**
 * Back squat, deadlift and bench press (and their barbell variations) can't be swapped.
 * Other squats (front, goblet, split and so on) can.
 */
function isGymOnly_(name) {
  var n = String(name || "").toLowerCase();
  if (/\b(front|goblet|split|bulgarian|hack|sissy|jump|air|wall)\b/.test(n)) return false;
  if (!/\b(squat|deadlift|bench|larsen press|spoto press|rack pull)\b/.test(n)) return false;
  return !/\b(romanian|rdl|stiff|single-leg|kettlebell|lunge|db|dumbbell|push-up|hip thrust|step-up)\b/.test(n);
}

/**
 * Suggested home swaps, used to pre-fill the Home swaps tab. First match wins.
 * [pattern, home swap, how to do it]. A blank swap means it can already be done at home as written.
 */
var SWAP_RULES = [
  [/no conditioning/, "", ""],
  [/conditioning circuit/, "Home circuit: burpees / mountain climbers / skipping", "Same work and rest times, rotate through the three."],
  [/agility ladder/, "Ladder drills on the ground", "Mark a ladder with tape, chalk or a towel line and run the same patterns."],
  [/skip|shadow|ankle mobility|band pull-apart|band pallof|clam shell|dead bug|plank|push-up|broad jump|bound|burpee|walking lunge|walk cool|hill walk|hill sprint|glute bridge|single-leg hip thrust|single-leg rdl|bulgarian|split squat|goblet squat \(db\)|^goblet squat$|lateral raise|hammer curl|^dumbbell (reverse lunge|romanian|shoulder press)|^db (romanian|walking|hammer|bulgarian|shoulder press)|seated (db|dumbbell) shoulder press|neutral-grip db overhead press|half-kneeling single-arm|push press \(db|overhead dumbbell tricep|single-arm (db|dumbbell) row|walking db lunge|sandbag or db lunges|step-up/, "", ""],
  [/bike sprint/, "Hill or stair sprints", "Same work and rest times. Walk back down to recover."],
  [/ski erg|rowing machine|row or run|run or row|easy bike|treadmill/, "Run or brisk walk", "Same time or intervals, done outside. Hills or stairs make it harder."],
  [/battle rope/, "Fast mountain climbers or burpees", "Same work and rest times."],
  [/sled/, "Wall push sprints or a backpack hill walk", "Lean into a wall with straight arms and drive the knees hard for the same time, or walk up a hill with a loaded backpack."],
  [/depth jump/, "Drop from a low step into a squat jump", "Step off a low step, land soft, then jump straight up."],
  [/box jump|hurdle jump/, "Squat jump", "Land soft and quiet, stand tall and reset before each rep."],
  [/wall ball/, "DB or backpack thruster", "Squat, then drive the weight overhead as you stand."],
  [/chest pass/, "Explosive push-up", "Push hard enough that your hands leave the floor (or do it against a wall)."],
  [/med ball|landmine rotation/, "Band or light DB woodchop", "Rotate through the hips, arms long, same reps each side."],
  [/kettlebell swing/, "DB swing", "Hold one DB by the end and snap the hips like a kettlebell swing."],
  [/kettlebell deadlift/, "DB or backpack deadlift", "Slow lower, squeeze the glutes at the top."],
  [/pallof/, "Band Pallof press", "Anchor the band at chest height (door anchor or a post) and press it out without rotating."],
  [/face pull/, "Band face pull", "Anchor the band at face height and pull to your eyes, elbows high."],
  [/external rotation/, "Band external rotation", "Elbow tucked to your side (a rolled towel helps), rotate out slowly."],
  [/cable fly/, "Band chest fly", "Anchor the band behind you (or loop it around your back) and hug forward."],
  [/chest fly/, "Floor DB fly", "Lie on the floor so your elbows stop at the ground."],
  [/pulldown|pull-up|chin-up/, "Band lat pulldown", "Anchor a band high (top of a door) and pull your elbows down to your ribs. Pull-ups if you have a bar."],
  [/trx|ring row/, "Under-table row", "Lie under a sturdy table, hold the edge and pull your chest up to it. Or a band row."],
  [/single-arm cable row|cable single-arm row/, "Single-arm band row", "Anchor the band at chest height, pull the elbow back past your ribs."],
  [/chest-supported|bent-over row|barbell row|pendlay|cable row|seated cable|machine row|t-bar/, "DB or band bent-over row", "Hinge forward with a flat back and pull to your belly button."],
  [/curl \+ pushdown/, "Band curl + band pushdown", "Stand on the band for curls, then anchor it high for pushdowns."],
  [/hamstring curl|leg curl|glute-ham|nordic/, "Slider hamstring curl", "On your back, heels on a towel on a smooth floor. Lift the hips and slide the heels in and out."],
  [/incline (db|dumbbell) curl|bicep curl|cable bicep curl/, "Band or DB curl", "Stand on the band (or use DBs), slow on the way down."],
  [/pushdown/, "Band tricep pushdown", "Anchor the band high (top of a door) and push down, elbows pinned."],
  [/skull crusher/, "Floor DB skull crusher", "Lie on the floor, lower the DBs to beside your head."],
  [/incline (db|dumbbell) press|db incline press/, "Feet-elevated push-up", "Feet on a couch or step. Or a DB floor press."],
  [/flat db press|db bench press|dumbbell bench press/, "DB floor press", "Lie on the floor, lower until your elbows touch the ground."],
  [/landmine press/, "Half-kneeling single-arm DB press", "Press up and slightly forward, ribs down."],
  [/overhead press/, "DB or band overhead press", "Standing, ribs down, squeeze the glutes."],
  [/hip thrust/, "DB hip thrust off the couch", "Upper back on the couch, DB on the hips. Single-leg if it's too easy."],
  [/romanian deadlift|barbell rdl|stiff-leg/, "DB or backpack RDL", "Push the hips back, flat back, slow on the way down."],
  [/good morning/, "Band good morning", "Stand on the band, loop it behind your neck and hinge."],
  [/hack squat|front squat/, "Goblet squat (DB or backpack)", "Heels raised on a small plate or book if you like, slow on the way down."],
  [/leg press/, "Goblet squat (DB or backpack)", "3 seconds on the way down. Add a few reps to make up for the lighter load."],
  [/leg extension/, "Wall sit", "Hold for about as long as your set would take (30-45 s)."],
  [/adduct/, "Short-lever Copenhagen plank", "Top knee on the couch, lift your hips and hold."],
  [/abduct/, "Banded crab walk", "Band around the knees, stay low and step sideways."],
  [/calf raise/, "Single-leg calf raise off a step", "Full stretch at the bottom, pause at the top."],
  [/cable crunch/, "Kneeling band crunch", "Anchor the band high, kneel and crunch down."],
  [/ab wheel/, "Plank walk-out", "From standing, walk your hands out to a long plank and back. Or a towel rollout on a smooth floor."],
  [/hanging/, "Lying leg raise", "Lower back pressed into the floor the whole time."],
  [/farmer/, "Heavy bag or DB farmer carry", "Fill two bags (or use DBs), walk tall for the same distance or time."],
  [/suitcase carry/, "Heavy bag or DB suitcase carry", "One side only, don't lean. Same distance each side."]
];

/** The suggested swap for an exercise: [home swap, how to do it]. */
function suggestSwap_(name) {
  if (isGymOnly_(name)) return [NO_SWAP, "Gym only"];
  var n = String(name || "").toLowerCase().trim();
  for (var i = 0; i < SWAP_RULES.length; i++) {
    if (SWAP_RULES[i][0].test(n)) return [SWAP_RULES[i][1], SWAP_RULES[i][2]];
  }
  return ["", ""];
}

function swapKey_(name) { return String(name || "").trim().toLowerCase().replace(/\s+/g, " "); }

/**
 * The Home swaps tab as { "<exercise>": { name, how, video } or { locked: true } or {} (no swap) }.
 * Type "No swap" in the Home swap column to keep an exercise gym only, or leave it blank for no swap button.
 */
function homeSwaps_(ss) {
  var out = {};
  var sheet = ss.getSheetByName(SWAPS_TAB);
  if (!sheet || sheet.getLastRow() < 2) return out;
  sheet.getRange(2, 1, sheet.getLastRow() - 1, SWAP_HEADERS.length).getDisplayValues().forEach(function (r) {
    var k = swapKey_(r[0]);
    if (!k) return;
    var swap = text_(r[1]);
    if (/^(no swap|gym only)/i.test(swap)) out[k] = { locked: true };
    else if (swap) out[k] = { name: swap, how: text_(r[2]), video: text_(r[3]) };
    else out[k] = {};
  });
  return out;
}

/** Adds each exercise's home swap (ex.home) or ex.locked, from the Home swaps tab or the built-in suggestions. */
function addHomeSwaps_(ss, blocks) {
  var tab = homeSwaps_(ss);
  blocks.forEach(function (b) {
    b.weeks.forEach(function (w) {
      w.days.forEach(function (d) {
        d.exercises.forEach(function (x) {
          var s = tab[swapKey_(x.name)];
          if (!s) {
            var sug = suggestSwap_(x.name);
            s = sug[0] === NO_SWAP ? { locked: true } : sug[0] ? { name: sug[0], how: sug[1] } : {};
          }
          if (s.locked) x.locked = true;
          else if (s.name) x.home = s;
        });
      });
    });
  });
  return blocks;
}

/**
 * Makes sure every exercise on the Programs tab has a row on the Home swaps tab, filled in with a
 * suggestion. Rows already there are never changed, so your own edits are kept. Returns how many it added.
 */
function syncHomeSwaps_(ss) {
  var sheet = ss.getSheetByName(SWAPS_TAB);
  var isNew = !sheet;
  if (isNew) {
    sheet = ss.insertSheet(SWAPS_TAB);
    sheet.appendRow(SWAP_HEADERS);
    styleHeader_(sheet, SWAP_HEADERS.length);
    sheet.setColumnWidth(1, 280);
    sheet.setColumnWidth(2, 280);
    sheet.setColumnWidth(3, 460);
    sheet.setColumnWidth(4, 200);
    // Gym only rows go grey, even ones you change later.
    var rule = SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=REGEXMATCH(LOWER($B2),"^(no swap|gym only)")')
      .setBackground("#e5e7eb").setFontColor("#6b7280").setRanges([sheet.getRange("A2:D")]).build();
    sheet.setConditionalFormatRules([rule]);
  }
  var have = {};
  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getDisplayValues().forEach(function (r) { have[swapKey_(r[0])] = true; });
  }
  var add = [];
  // Team programs (a Clients row with Type "Team") have no swaps, so their drills stay off this tab.
  var teamPrograms = {};
  readTab_(ss, CLIENTS_TAB).forEach(function (c) {
    if (isTeam_(c.Type)) teamPrograms[String(c.Program || c.Name || "").trim().toLowerCase()] = true;
  });
  readTab_(ss, PROGRAMS_TAB).forEach(function (r) {
    if (teamPrograms[String(r.Program || "").trim().toLowerCase()]) return;
    var name = text_(r.Exercise), k = swapKey_(name);
    if (!k || have[k]) return;
    have[k] = true;
    var sug = suggestSwap_(name);
    add.push([cell_(name), sug[0], sug[1], ""]);
  });
  if (isNew) add.sort(function (a, b) { return a[0].toLowerCase() < b[0].toLowerCase() ? -1 : 1; });
  if (add.length) sheet.getRange(sheet.getLastRow() + 1, 1, add.length, SWAP_HEADERS.length).setValues(add);
  return add.length;
}

/**
 * A YouTube search for an exercise's demo. Used when the Video cell (on Programs or Home swaps) is empty.
 * The main lifts (gym only) don't get one. Paste your own video link in the Video column to use that instead.
 */
function demoLink_(name) {
  var q = String(name || "").split(/\s+[—–]\s+|:\s/)[0].trim();
  return q ? "https://www.youtube.com/results?search_query=" + encodeURIComponent(q + " exercise demo") : "";
}
function addDemoLinks_(blocks) {
  blocks.forEach(function (b) {
    b.weeks.forEach(function (w) {
      w.days.forEach(function (d) {
        d.exercises.forEach(function (x) {
          if (/^(none|no video|-)$/i.test(String(x.video || "").trim())) { x.video = ""; return; } // "none" in the Video column: no button
          if (!x.video && !x.locked && !isGymOnly_(x.name)) x.video = demoLink_(x.name);
          if (x.home && !x.home.video) x.home.video = demoLink_(x.home.name);
        });
      });
    });
  });
  return blocks;
}

/** ScoutCo menu → Set up home swaps. */
function setupHomeSwaps() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var added = syncHomeSwaps_(ss);
  ss.setActiveSheet(ss.getSheetByName(SWAPS_TAB));
  SpreadsheetApp.getUi().alert("Done! " + (added ? added + " exercises added. " : "Every exercise is already listed. ") +
    "Clients see a \"Swap for home\" button on any exercise with something in the Home swap column.\n\n" +
    "Change any swap by typing over it. Type \"No swap\" to keep an exercise gym only, or clear the cell for no button. " +
    "New exercises you add to Programs get a row here each time you open the sheet.");
}

/** The Progress tab's "Home swap" column number (adds the heading if it isn't there yet). */
function swapCol_(sheet, create) {
  var width = Math.max(sheet.getLastColumn(), 1);
  var h = sheet.getRange(1, 1, 1, width).getDisplayValues()[0].map(function (x) { return String(x).trim().toLowerCase(); });
  var at = h.indexOf("home swap");
  if (at >= 0) return at + 1;
  if (!create) return 0;
  var col = width + 1;
  sheet.getRange(1, col).setValue("Home swap").setFontWeight("bold").setBackground("#ede9fe");
  sheet.setColumnWidth(col, 220);
  return col;
}

function plural_(n, word) { return n + " " + word + (n === 1 ? "" : "s"); }

/** All rows below the headings of a tab, as raw values (dates stay dates). */
function rowsOf_(ss, name, width) {
  var sheet = ss.getSheetByName(name);
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, width).getValues();
}

/** Creates the Clients and Programs tabs with headings and an example. */
function setupSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  var clients = ss.getSheetByName(CLIENTS_TAB) || ss.insertSheet(CLIENTS_TAB);
  if (clients.getLastRow() === 0) {
    clients.appendRow(CLIENT_HEADERS);
    clients.appendRow([newCode_([]), "Example Client", "Example Client", "Yes", "Welcome to ScoutCo! Any questions, just message me."]);
    styleHeader_(clients, CLIENT_HEADERS.length);
    clients.setColumnWidth(5, 380);
  }

  var programs = ss.getSheetByName(PROGRAMS_TAB) || ss.insertSheet(PROGRAMS_TAB);
  if (programs.getLastRow() === 0) {
    programs.appendRow(PROGRAM_HEADERS);
    [
      ["Example Client", "Block 1", "Week 1", "Day 1 · Lower", "A1", "Back squat", "4", "6", "75%", "3-1-1", "2-3 min", "Brace hard.", ""],
      ["Example Client", "Block 1", "Week 1", "Day 1 · Lower", "B1", "Romanian deadlift", "3", "8", "RPE 7", "", "90 s", "", ""],
      ["Example Client", "Block 1", "Week 1", "Day 2 · Upper", "A1", "Bench press", "4", "6", "75%", "", "2-3 min", "", ""],
      ["Example Client", "Block 1", "Week 1", "Day 2 · Upper", "A2", "Chin-up", "4", "6-8", "Bodyweight", "", "2 min", "", ""]
    ].forEach(function (r) { programs.appendRow(r); });
    styleHeader_(programs, PROGRAM_HEADERS.length);
    programs.setColumnWidth(12, 300);
  }

  var blocksTab = ss.getSheetByName(BLOCKS_TAB) || ss.insertSheet(BLOCKS_TAB);
  if (blocksTab.getLastRow() === 0) {
    blocksTab.appendRow(BLOCK_HEADERS);
    blocksTab.appendRow(["Example Client", "Block 1", new Date()]);
    styleHeader_(blocksTab, BLOCK_HEADERS.length);
    blocksTab.getRange("C2:C").setNumberFormat("dd/mm/yyyy");
  }

  tab_(ss, PROGRESS_TAB, PROGRESS_HEADERS).setColumnWidth(6, 220);
  tab_(ss, FEEDBACK_TAB, FEEDBACK_HEADERS).setColumnWidth(6, 420);
  tab_(ss, WEIGHTS_TAB, WEIGHT_HEADERS).setColumnWidth(6, 220);
  setupCheckinsTab_(ss);
  setupSettingsTab_(ss);
  todoTab_(ss);

  var first = ss.getSheets()[0];
  if (first.getName() !== CLIENTS_TAB && first.getName() !== PROGRAMS_TAB && first.getLastRow() === 0) {
    ss.deleteSheet(first);
  }
  SpreadsheetApp.getUi().alert("Done! Your tabs are ready.");
}

/** The Check-ins tab, with the reply column highlighted so it's easy to spot. */
function setupCheckinsTab_(ss) {
  var sheet = tab_(ss, CHECKINS_TAB, CHECKIN_HEADERS);
  sheet.getRange("B2:B").setNumberFormat("dd/mm/yyyy");
  sheet.setColumnWidth(10, 320);
  sheet.setColumnWidth(11, 320);
  sheet.getRange(1, 11).setBackground("#bbf7d0");
  callLinkCol_(sheet);
  return sheet;
}

/** Column M on Check-ins: tick "Send call link" and that client gets a Book a check-in call button in their app. */
function callLinkCol_(sheet) {
  if (!sheet || (text_(sheet.getRange(1, 13).getValue()) === "Send call link" && sheet.getRange(2, 13).getDataValidation())) return;
  sheet.getRange(1, 13).setValue("Send call link").setFontWeight("bold").setBackground("#bbf7d0");
  sheet.getRange(2, 13, Math.max(sheet.getMaxRows() - 1, 1), 1).insertCheckboxes();
  sheet.setColumnWidth(13, 120);
}

/** The Settings tab: one setting per row (Setting | Value). */
function setupSettingsTab_(ss) {
  var sheet = ss.getSheetByName(SETTINGS_TAB);
  if (!sheet) {
    sheet = ss.insertSheet(SETTINGS_TAB);
    sheet.appendRow(["Setting", "Value"]);
    styleHeader_(sheet, 2);
    sheet.setColumnWidth(1, 240);
    sheet.setColumnWidth(2, 480);
  }
  var names = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), 1).getDisplayValues().map(function (r) { return String(r[0]).trim().toLowerCase(); });
  if (names.indexOf(BOOKING_SETTING.toLowerCase()) === -1) sheet.appendRow([BOOKING_SETTING, BOOKING_DEFAULT]);
  return sheet;
}

/** ScoutCo menu → Set up online clients: adds the Check-ins and Settings tabs. */
function setupOnline() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  setupCheckinsTab_(ss);
  ss.setActiveSheet(setupSettingsTab_(ss));
  SpreadsheetApp.getUi().alert("Done! The Book a check-in call button uses the link next to \"" +
    BOOKING_SETTING + "\" on the Settings tab. You can change it there any time.\n\nOnline clients' check-ins will land on the Check-ins tab. " +
    "Type your reply in the green \"Reply from Kirst\" column.");
}

/** ScoutCo menu → Set up to-do list: adds the To-do tab. */
function setupTodo() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setActiveSheet(todoTab_(ss));
  SpreadsheetApp.getUi().alert("Done! Type a task in the Task column (one per row) and tick the Done box when it's finished.\n\n" +
    "Tasks show in the To-do tab of your coach app, and anything you add or tick there lands here too.");
}

/** Asks for a name, then adds a client row with a fresh private code. */
function addClient() {
  var ui = SpreadsheetApp.getUi();
  var res = ui.prompt("Add a new client", "Client's full name:", ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  var name = res.getResponseText().trim();
  if (!name) return;

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(CLIENTS_TAB);
  if (!sheet) { ui.alert("Run ScoutCo → Set up tabs first."); return; }
  var existing = readTab_(ss, CLIENTS_TAB).map(function (c) { return normalise_(c.Code); });
  var code = newCode_(existing);
  // Put the client in the first empty row (not appendRow, which a link formula pushes to the bottom).
  var last = Math.max(sheet.getLastRow(), 2);
  var colA = sheet.getRange(2, 1, last - 1, 1).getDisplayValues();
  var row = 2;
  while (row - 2 < colA.length && String(colA[row - 2][0]).trim() !== "") row++;
  sheet.getRange(row, 1, 1, 5).setValues([[code, name, name, "Yes", ""]]);
  ui.alert(name + "'s code is:\n\n" + code + "\n\nAdd their exercises on the Programs tab with \"" + name + "\" in the Program column.");
}

/** Random code like SC-7Q4K9X (no look-alike letters such as O/0 or I/1). */
function newCode_(existing) {
  var chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  var code;
  do {
    code = "SC-";
    for (var i = 0; i < 6; i++) code += chars.charAt(Math.floor(Math.random() * chars.length));
  } while (existing.indexOf(code) !== -1);
  return code;
}

function styleHeader_(sheet, n) {
  sheet.getRange(1, 1, 1, n).setFontWeight("bold").setBackground("#ede9fe");
  sheet.setFrozenRows(1);
}

/* ------------------------------------------------------------------ */
/* Client profiles: photo, 1RMs, date of birth, goals, hobbies, food.  */
/* Name and Type come from the Clients tab. Clients fill in the rest.  */
/* ------------------------------------------------------------------ */

var PROFILES_TAB = "Profiles";
// [field the app uses, heading on the tab]. Columns are found by heading, so you can move them around.
var PROFILE_COLS = [
  ["name", "Client"], ["type", "Type"], ["photo", "Photo"], ["dob", "Date of birth"], ["age", "Age"],
  ["squat", "Back squat 1RM (kg)"], ["deadlift", "Deadlift 1RM (kg)"], ["bench", "Bench press 1RM (kg)"],
  ["goals", "Health and fitness goals"], ["hobbies", "Hobbies and interests"], ["food", "Favourite food"],
  ["updated", "Updated"], ["code", "Code"], ["photoData", "Photo data"]
];
var PB_TAB = "PBs";
var PB_HEADERS = ["Date", "Client", "Lift", "New 1RM (kg)", "Old 1RM (kg)", "Logged on", "ID", "Code"];
var LIFT_COLS = { squat: "squat", deadlift: "deadlift", bench: "bench" };

function safely_(fn, fallback) { try { return fn(); } catch (err) { return fallback; } }

/** The Profiles tab, created the first time it's needed. */
function profilesTab_(ss) {
  var sheet = ss.getSheetByName(PROFILES_TAB);
  if (sheet) return sheet;
  sheet = ss.insertSheet(PROFILES_TAB);
  var heads = PROFILE_COLS.map(function (c) { return c[1]; });
  sheet.appendRow(heads);
  styleHeader_(sheet, heads.length);
  sheet.setFrozenColumns(1);
  var widths = { name: 160, type: 130, photo: 90, dob: 110, age: 50, goals: 320, hobbies: 280, food: 180, updated: 110, code: 100, photoData: 60 };
  PROFILE_COLS.forEach(function (c, i) { if (widths[c[0]]) sheet.setColumnWidth(i + 1, widths[c[0]]); });
  sheet.getRange(2, 4, sheet.getMaxRows() - 1, 1).setNumberFormat("dd/mm/yyyy");
  sheet.getRange(2, 12, sheet.getMaxRows() - 1, 1).setNumberFormat("dd/mm/yyyy");
  // The photo is also kept as text so the app can show it. That column is hidden.
  sheet.getRange(1, 14, sheet.getMaxRows(), 1).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
  sheet.hideColumns(14);
  sheet.getRange(1, 3, 1, 9).setBackground("#bbf7d0"); // what the client fills in
  return sheet;
}

/** Where each Profiles column is (1-based), found by heading. Missing headings are added on the right. */
function profileCols_(sheet) {
  var width = Math.max(sheet.getLastColumn(), 1);
  var h = sheet.getRange(1, 1, 1, width).getDisplayValues()[0].map(function (x) { return String(x).trim().toLowerCase(); });
  var cols = {};
  PROFILE_COLS.forEach(function (c) {
    var at = h.indexOf(c[1].toLowerCase());
    if (at < 0) {
      at = h.length;
      h.push(c[1].toLowerCase());
      sheet.getRange(1, at + 1).setValue(c[1]).setFontWeight("bold").setBackground("#ede9fe");
    }
    cols[c[0]] = at + 1;
  });
  cols.width = h.length;
  return cols;
}

function colLetter_(n) { var s = ""; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }

/** The row number for this client on Profiles, adding a row (with their name and type) if they don't have one. */
function profileRow_(sheet, cols, client, create) {
  var code = normalise_(client.Code);
  var last = sheet.getLastRow();
  if (last >= 2) {
    var codes = sheet.getRange(2, cols.code, last - 1, 1).getDisplayValues();
    for (var i = 0; i < codes.length; i++) if (normalise_(codes[i][0]) === code) return i + 2;
  }
  if (!create) return 0;
  var row = last + 1;
  sheet.getRange(row, cols.code).setValue(code);
  fillClientCells_(sheet, cols, row, client);
  return row;
}

/** Name, Type and the Age formula: kept in step with the Clients tab. */
function fillClientCells_(sheet, cols, row, client) {
  sheet.getRange(row, cols.name).setValue(cell_(String(client.Name || "")));
  sheet.getRange(row, cols.type).setValue(cell_(String(client.Type || "")));
  var dob = colLetter_(cols.dob) + row;
  sheet.getRange(row, cols.age).setFormula('=IF(' + dob + '="","",DATEDIF(' + dob + ',TODAY(),"Y"))');
}

/** This client's profile for the app, or null if they don't have a row yet. */
function profileFor_(ss, code) { return profilesByCode_(ss)[code] || null; }

/** Every filled-in row on the Profiles tab, as { "<code>": { dob, squat, ..., photo, at } }. */
function profilesByCode_(ss) {
  var out = {};
  var sheet = ss.getSheetByName(PROFILES_TAB);
  if (!sheet || sheet.getLastRow() < 2) return out;
  var cols = profileCols_(sheet);
  var tz = ss.getSpreadsheetTimeZone();
  sheet.getRange(2, 1, sheet.getLastRow() - 1, cols.width).getValues().forEach(function (r) {
    var code = normalise_(r[cols.code - 1]);
    if (!code) return;
    var get = function (f) { return text_(r[cols[f] - 1]).replace(/^'/, ""); };
    var dob = toDate_(r[cols.dob - 1]);
    var upd = r[cols.updated - 1];
    var p = { dob: dob ? Utilities.formatDate(dob, tz, "yyyy-MM-dd") : "", at: upd instanceof Date ? upd.getTime() : 0 };
    ["goals", "hobbies", "food"].forEach(function (f) { p[f] = get(f); });
    ["squat", "deadlift", "bench"].forEach(function (f) { var n = kg_(r[cols[f] - 1]); p[f] = n ? String(n) : ""; });
    var photo = get("photoData");
    p.photo = /^data:image\//.test(photo) ? photo : "";
    // A row with only name and type (from Set up client profiles) counts as not filled in yet.
    var filled = ["dob", "goals", "hobbies", "food", "squat", "deadlift", "bench", "photo"].some(function (f) { return p[f]; });
    if (filled || p.at) out[code] = p;
  });
  return out;
}

/** This client's last 20 PBs, newest first. */
function pbsFor_(ss, code) {
  var out = [];
  rowsOf_(ss, PB_TAB, PB_HEADERS.length).forEach(function (r) {
    if (normalise_(r[7]) !== code) return;
    out.push({ at: r[0] instanceof Date ? r[0].getTime() : 0, lift: text_(r[2]), kg: kg_(r[3]), prev: kg_(r[4]) });
  });
  out.sort(function (a, b) { return b.at - a.at; });
  return out.slice(0, 20);
}

/** A weight in kg from a cell like 100, "100", "100 kg". 0 if there isn't one. */
function kg_(v) {
  if (typeof v === "number") return v > 0 && v < 1000 ? Math.round(v * 2) / 2 : 0;
  var m = String(v == null ? "" : v).replace(",", ".").match(/\d+(?:\.\d+)?/);
  var n = m ? parseFloat(m[0]) : 0;
  return n > 0 && n < 1000 ? Math.round(n * 2) / 2 : 0;
}

/** Saves the profile the client filled in on the app. */
function saveProfile_(ss, client, ev) {
  var sheet = profilesTab_(ss), cols = profileCols_(sheet);
  var row = profileRow_(sheet, cols, client, true);
  fillClientCells_(sheet, cols, row, client);
  var dob = String(ev.dob || "");
  sheet.getRange(row, cols.dob).setValue(/^\d{4}-\d{2}-\d{2}$/.test(dob) ? Utilities.parseDate(dob, ss.getSpreadsheetTimeZone(), "yyyy-MM-dd") : "");
  ["squat", "deadlift", "bench"].forEach(function (f) { var n = kg_(ev[f]); sheet.getRange(row, cols[f]).setValue(n || ""); });
  ["goals", "hobbies", "food"].forEach(function (f) { sheet.getRange(row, cols[f]).setValue(cell_(clip_(ev[f], 1000).trim())); });
  sheet.getRange(row, cols.updated).setValue(new Date());
  setPhoto_(sheet, cols, row, client, String(ev.photo || ""));
}

/** Puts the photo in the sheet (so you can see it) and in the hidden Photo data column (for the app). */
function setPhoto_(sheet, cols, row, client, photo) {
  var ok = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(photo) && photo.length <= 48000;
  var current = text_(sheet.getRange(row, cols.photoData).getValue());
  if (ok && current === photo) return; // same photo as before
  if (!ok) {
    sheet.getRange(row, cols.photoData).setValue("");
    sheet.getRange(row, cols.photo).setValue("");
    return;
  }
  sheet.getRange(row, cols.photoData).setValue(photo);
  try {
    var img = SpreadsheetApp.newCellImage().setSourceUrl(photo).setAltTextTitle(String(client.Name || "Photo")).build();
    sheet.getRange(row, cols.photo).setValue(img);
    sheet.setRowHeight(row, 80);
  } catch (err) {
    sheet.getRange(row, cols.photo).setValue("✓ in app");
  }
}

/** A client beat their 1RM: log it on the PBs tab and update Profiles (only ever upwards). */
function savePb_(ss, client, ev) {
  var field = LIFT_COLS[String(ev.liftId || "")];
  var kg = kg_(ev.kg);
  if (!field || !kg) return;
  var pbs = tab_(ss, PB_TAB, PB_HEADERS);
  var ids = pbs.getRange(1, 7, Math.max(pbs.getLastRow(), 1), 1).getValues().map(function (r) { return String(r[0]); });
  if (ids.indexOf(String(ev.id)) !== -1) return; // already saved
  var where = [ev.exercise, ev.weight ? "logged " + clip_(ev.weight, 40) : "", ev.block, ev.week, ev.session].map(function (x) { return clip_(x, 100).trim(); }).filter(String).join(" · ");
  pbs.appendRow([new Date(), cell_(String(client.Name || client.Code)), cell_(clip_(ev.lift, 40)), kg, kg_(ev.prev) || "", cell_(where), String(ev.id), normalise_(client.Code)]);

  var sheet = profilesTab_(ss), cols = profileCols_(sheet);
  var row = profileRow_(sheet, cols, client, true);
  var cell = sheet.getRange(row, cols[field]);
  if (kg > kg_(cell.getValue())) cell.setValue(kg);
  sheet.getRange(row, cols.updated).setValue(new Date());
}

/** Gives every active client (not your Coach row) a Profiles row, and refreshes names and types. */
function syncProfiles_(ss) {
  var sheet = profilesTab_(ss), cols = profileCols_(sheet), added = 0;
  readTab_(ss, CLIENTS_TAB).forEach(function (c) {
    if (!String(c.Code || "").trim() || isOff_(c.Active) || isCoach_(c.Type) || isTeam_(c.Type)) return;
    var row = profileRow_(sheet, cols, c, false);
    if (!row) { profileRow_(sheet, cols, c, true); added++; }
    else {
      var cur = sheet.getRange(row, 1, 1, cols.width).getDisplayValues()[0];
      if (cur[cols.name - 1] !== String(c.Name || "") || cur[cols.type - 1] !== String(c.Type || "")) fillClientCells_(sheet, cols, row, c);
    }
  });
  return added;
}

/** Clients with a birthday in the next `days` days: [{ code, date, age }]. */
function birthdaysSoon_(ss, days) {
  var sheet = ss.getSheetByName(PROFILES_TAB);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var cols = profileCols_(sheet), out = [];
  var now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  sheet.getRange(2, 1, sheet.getLastRow() - 1, cols.width).getValues().forEach(function (r) {
    var dob = toDate_(r[cols.dob - 1]);
    if (!dob) return;
    for (var y = today.getFullYear(); y <= today.getFullYear() + 1; y++) {
      var next = new Date(y, dob.getMonth(), dob.getDate());
      var diff = Math.round((next - today) / 864e5);
      if (diff >= 0 && diff < days) { out.push({ code: normalise_(r[cols.code - 1]), date: next, age: y - dob.getFullYear() }); break; }
      if (diff >= 0) break;
    }
  });
  return out.sort(function (a, b) { return a.date - b.date; });
}

/** ScoutCo menu → Set up client profiles. */
function setupProfiles() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var added = syncProfiles_(ss);
  tab_(ss, PB_TAB, PB_HEADERS).setColumnWidth(6, 360);
  coachTab_(ss);
  ss.setActiveSheet(ss.getSheetByName(PROFILES_TAB));
  SpreadsheetApp.getUi().alert("Done! " + (added ? added + " clients added to the Profiles tab. " : "Every client is already on the Profiles tab. ") +
    "Names and types come from the Clients tab. The green columns fill in when clients complete their profile in the app.\n\n" +
    "When a client logs a weight heavier than their 1RM on back squat, deadlift or bench press, they get a PB pop-up, " +
    "their 1RM updates here and the PB is listed on the PBs tab. PBs and birthdays also show in your Monday email.\n\n" +
    "Your own profile goes on the Coach profile tab. Fill it in from the Profile tab of your coach app (or type it there), and clients see it on their ScoutCo HQ tab.");
}

/* ------------------------------------------------------------------ */
/* Your coach profile (clients see it) and every client's profile      */
/* for your coach app.                                                 */
/* ------------------------------------------------------------------ */

var COACH_TAB = "Coach profile";
// [field the app uses, label in column A]. Type straight into column B to change anything.
var COACH_ROWS = [
  ["photo", "Photo"], ["about", "About me"], ["quals", "Qualifications and experience"],
  ["hobbies", "Hobbies and interests"], ["food", "Favourite food"], ["updated", "Updated"], ["photoData", "Photo data (for the app)"]
];

/** The Coach profile tab: one row per item, with the label in column A and your answer in column B. */
function coachTab_(ss) {
  var sheet = ss.getSheetByName(COACH_TAB);
  if (!sheet) {
    sheet = ss.insertSheet(COACH_TAB);
    sheet.appendRow(["Item", "Your answer"]);
    styleHeader_(sheet, 2);
    sheet.setColumnWidth(1, 240);
    sheet.setColumnWidth(2, 520);
  }
  var labels = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), 1).getDisplayValues().map(function (r) { return String(r[0]).trim().toLowerCase(); });
  COACH_ROWS.forEach(function (r) {
    if (labels.indexOf(r[1].toLowerCase()) === -1) { sheet.appendRow([r[1], ""]); labels.push(r[1].toLowerCase()); }
  });
  var dataRow = labels.indexOf(COACH_ROWS[6][1].toLowerCase()) + 1;
  sheet.getRange(dataRow, 2).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
  if (!sheet.isRowHiddenByUser(dataRow)) sheet.hideRows(dataRow);
  sheet.getRange(2, 2, sheet.getLastRow() - 1, 1).setVerticalAlignment("top");
  return sheet;
}

/** Row number of each item on the Coach profile tab: { about: 3, ... }. */
function coachRows_(sheet) {
  var labels = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), 1).getDisplayValues().map(function (r) { return String(r[0]).trim().toLowerCase(); });
  var rows = {};
  COACH_ROWS.forEach(function (r) { var at = labels.indexOf(r[1].toLowerCase()); if (at >= 0) rows[r[0]] = at + 1; });
  return rows;
}

/** Your profile for the app, or null if the tab isn't there yet. */
function coachProfile_(ss) {
  var sheet = ss.getSheetByName(COACH_TAB);
  if (!sheet || sheet.getLastRow() < 2) return null;
  var rows = coachRows_(sheet);
  var vals = sheet.getRange(1, 2, sheet.getLastRow(), 1).getValues();
  var get = function (f) { return rows[f] ? text_(vals[rows[f] - 1][0]) : ""; };
  var photo = get("photoData");
  var upd = rows.updated ? vals[rows.updated - 1][0] : "";
  return { photo: /^data:image\//.test(photo) ? photo : "", about: get("about"), quals: get("quals"), hobbies: get("hobbies"), food: get("food"),
    at: upd instanceof Date ? upd.getTime() : 0 };
}

/** Saves what you typed on the Profile tab of your coach app. */
function saveCoachProfile_(ss, client, ev) {
  var sheet = coachTab_(ss), rows = coachRows_(sheet);
  ["about", "quals", "hobbies", "food"].forEach(function (f) { sheet.getRange(rows[f], 2).setValue(cell_(clip_(ev[f], 2000).trim())); });
  sheet.getRange(rows.updated, 2).setValue(new Date()).setNumberFormat("dd/mm/yyyy h:mm am/pm");
  var photo = String(ev.photo || "");
  var ok = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(photo) && photo.length <= 48000;
  if (ok && text_(sheet.getRange(rows.photoData, 2).getValue()) === photo) return;
  sheet.getRange(rows.photoData, 2).setValue(ok ? photo : "");
  sheet.getRange(rows.photo, 2).setValue("");
  if (!ok) return;
  try {
    sheet.getRange(rows.photo, 2).setValue(SpreadsheetApp.newCellImage().setSourceUrl(photo).setAltTextTitle("Coach photo").build());
    sheet.setRowHeight(rows.photo, 120);
  } catch (err) {
    sheet.getRange(rows.photo, 2).setValue("✓ in app");
  }
}

/** Every active client's profile (and latest PBs) for your coach app, in the Clients tab's order. */
function clientProfiles_(ss) {
  var out = [], byCode = {}, profiles = profilesByCode_(ss), salt = safely_(communitySalt_, "");
  readTab_(ss, CLIENTS_TAB).forEach(function (c) {
    var code = normalise_(c.Code);
    if (!code || isOff_(c.Active) || isCoach_(c.Type) || isTeam_(c.Type)) return;
    var p = profiles[code] || {};
    var row = { name: String(c.Name || ""), type: String(c.Type || ""), photo: p.photo || "", dob: p.dob || "",
      squat: p.squat || "", deadlift: p.deadlift || "", bench: p.bench || "", goals: p.goals || "", hobbies: p.hobbies || "", food: p.food || "",
      at: p.at || (p.dob || p.goals || p.photo ? 1 : 0), pbs: [], vid: salt ? personId_(code, salt) : "",
      message: String(c.Message || "").trim(), reaction: reactionFor_(c) };
    byCode[code] = row;
    out.push(row);
  });
  rowsOf_(ss, PB_TAB, PB_HEADERS.length).forEach(function (r) {
    var row = byCode[normalise_(r[7])];
    if (row) row.pbs.push({ at: r[0] instanceof Date ? r[0].getTime() : 0, lift: text_(r[2]), kg: kg_(r[3]), prev: kg_(r[4]) });
  });
  out.forEach(function (row) { row.pbs.sort(function (a, b) { return b.at - a.at; }); row.pbs = row.pbs.slice(0, 5); });
  return out;
}

/* ------------------------------------------------------------------ */
/* Lift Club Community: a board where every client and coach can post, */
/* react and reply. Tick "Hide" on the tab to take a post down.        */
/* ------------------------------------------------------------------ */

var COMMUNITY_TAB = "Lift Club Community";
var COMMUNITY_HEADERS = ["Posted", "From", "Post", "Replying to", "Hide", "Reactions", "ID", "Reply to ID", "Reaction data", "Code", "Photo"];
var COMMUNITY_REACTIONS = ["💪", "🔥", "👏", "❤️"];
var COMMUNITY_SHOW = 60; // newest posts sent to the app (each with all its replies)
// [column, 1-based]. The tab is created with these, in this order.
var CC = { at: 1, from: 2, text: 3, replyTo: 4, hide: 5, reactions: 6, id: 7, parent: 8, data: 9, code: 10, photo: 11 };
var COMMUNITY_PHOTO_FOLDER = "ScoutCo Lift Club photos";
var COMMUNITY_PHOTO_MAX = 4 * 1024 * 1024; // the app shrinks photos well under this first

/** The Lift Club Community tab, created the first time it's needed. */
function communityTab_(ss) {
  var sheet = ss.getSheetByName(COMMUNITY_TAB);
  if (sheet) {
    // Tabs made before photos came in get the Photo column on the end.
    if (sheet.getMaxColumns() < CC.photo) sheet.insertColumnsAfter(sheet.getMaxColumns(), CC.photo - sheet.getMaxColumns());
    if (!String(sheet.getRange(1, CC.photo).getValue()).trim()) {
      sheet.getRange(1, CC.photo).setValue("Photo");
      styleHeader_(sheet, CC.photo);
      sheet.setColumnWidth(CC.photo, 260);
    }
    return sheet;
  }
  sheet = ss.insertSheet(COMMUNITY_TAB);
  sheet.appendRow(COMMUNITY_HEADERS);
  styleHeader_(sheet, COMMUNITY_HEADERS.length);
  sheet.setColumnWidth(CC.at, 130);
  sheet.setColumnWidth(CC.from, 130);
  sheet.setColumnWidth(CC.text, 420);
  sheet.setColumnWidth(CC.replyTo, 220);
  sheet.setColumnWidth(CC.hide, 60);
  sheet.setColumnWidth(CC.reactions, 140);
  sheet.setColumnWidth(CC.photo, 260);
  sheet.getRange(2, CC.at, sheet.getMaxRows() - 1, 1).setNumberFormat("dd/mm/yyyy h:mm am/pm");
  sheet.getRange(2, CC.text, sheet.getMaxRows() - 1, 2).setWrap(true);
  sheet.getRange(1, CC.hide).setBackground("#fecaca").setNote("Tick to hide a post (and its replies) from everyone. Untick to bring it back.");
  sheet.hideColumns(CC.id, 4); // ID, Reply to ID, Reaction data, Code: the app needs these, you don't
  return sheet;
}

/** A private, random salt so the app can tell people apart without ever seeing anyone's code. */
function communitySalt_() {
  var props = PropertiesService.getScriptProperties();
  var salt = props.getProperty("communitySalt");
  if (!salt) { salt = Utilities.getUuid(); props.setProperty("communitySalt", salt); }
  return salt;
}
function personId_(code, salt) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + "|" + normalise_(code));
  return bytes.slice(0, 8).map(function (b) { return ((b + 256) % 256).toString(16).replace(/^(.)$/, "0$1"); }).join("");
}

/** The name shown on posts: first name and last initial ("Ali V."). Coaches show their first name. */
function communityName_(client) {
  var parts = String(client.Name || "").trim().split(/\s+/).filter(String);
  if (!parts.length) return isCoach_(client.Type) ? "Coach" : "ScoutCo member";
  var first = parts[0];
  if (isCoach_(client.Type)) return /^kirst/i.test(first) ? "Kirst" : first;
  return first + (parts.length > 1 ? " " + parts[parts.length - 1].charAt(0).toUpperCase() + "." : "");
}

function reactionData_(v) {
  try { var o = JSON.parse(String(v || "{}")); return o && typeof o === "object" ? o : {}; } catch (err) { return {}; }
}
function reactionSummary_(data) {
  return COMMUNITY_REACTIONS.filter(function (e) { return (data[e] || []).length; })
    .map(function (e) { return e + " " + data[e].length; }).join("  ");
}

/** Every row on the tab: [{ row, at, text, hide, id, parent, data, code }]. */
function communityRows_(sheet) {
  var last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, COMMUNITY_HEADERS.length).getValues().map(function (r, i) {
    return { row: i + 2, at: r[CC.at - 1] instanceof Date ? r[CC.at - 1].getTime() : 0, from: text_(r[CC.from - 1]),
      text: text_(r[CC.text - 1]).replace(/^'/, ""), hide: isTicked_(r[CC.hide - 1]), id: text_(r[CC.id - 1]),
      parent: text_(r[CC.parent - 1]), data: reactionData_(r[CC.data - 1]), code: normalise_(r[CC.code - 1]),
      photo: photoId_(r[CC.photo - 1]) };
  }).filter(function (p) { return p.id && (p.text || p.photo); });
}

/** What the Lift Club Community tab in the app shows: the newest posts, their replies, and who wrote them. */
function communityFeed_(ss, code) {
  var sheet = ss.getSheetByName(COMMUNITY_TAB);
  var salt = communitySalt_();
  var me = personId_(code, salt);
  if (!sheet) return { me: me, posts: [], people: {} };

  var all = communityRows_(sheet);
  var visible = {};
  all.forEach(function (p) { if (!p.hide && !p.parent) visible[p.id] = p; });
  var tops = Object.keys(visible).map(function (k) { return visible[k]; })
    .sort(function (a, b) { return b.at - a.at; }).slice(0, COMMUNITY_SHOW);
  var shown = {};
  tops.forEach(function (p) { shown[p.id] = true; });
  var replies = all.filter(function (p) { return !p.hide && p.parent && shown[p.parent]; });

  // Names and photos, looked up now so a new photo shows on old posts too.
  var clients = {}, profiles = safely_(function () { return profilesByCode_(ss); }, {});
  readTab_(ss, CLIENTS_TAB).forEach(function (c) { if (normalise_(c.Code)) clients[normalise_(c.Code)] = c; });
  var coachPhoto = null;
  var people = {}, ids = {};
  var item = function (p) {
    var pid = ids[p.code] || (ids[p.code] = personId_(p.code, salt));
    if (!people[pid]) {
      var c = clients[p.code], coach = !!(c && isCoach_(c.Type)), photo = "";
      if (coach) {
        if (coachPhoto === null) coachPhoto = safely_(function () { return (coachProfile_(ss) || {}).photo || ""; }, "");
        photo = coachPhoto;
      } else if (c && profiles[p.code]) photo = profiles[p.code].photo || "";
      people[pid] = { name: c ? communityName_(c) : (p.from || "ScoutCo member"), photo: photo, coach: coach };
    }
    var counts = {}, mine = [];
    COMMUNITY_REACTIONS.forEach(function (e) {
      var who = p.data[e] || [];
      if (who.length) counts[e] = who.length;
      if (who.indexOf(me) !== -1) mine.push(e);
    });
    return { id: p.id, by: pid, at: p.at, text: p.text, photo: p.photo || "", parent: p.parent || "", counts: counts, mine: mine };
  };
  return { me: me, posts: tops.map(item).concat(replies.map(item)), people: people, reactions: COMMUNITY_REACTIONS };
}

/** When the newest post (not your own) went up, so the app can put a dot on the tab. */
function communityLatest_(ss, code) {
  var sheet = ss.getSheetByName(COMMUNITY_TAB);
  if (!sheet || sheet.getLastRow() < 2) return 0;
  var last = sheet.getLastRow(), from = Math.max(2, last - 49);
  var latest = 0;
  sheet.getRange(from, 1, last - from + 1, COMMUNITY_HEADERS.length).getValues().forEach(function (r) {
    var at = r[CC.at - 1] instanceof Date ? r[CC.at - 1].getTime() : 0;
    if (at > latest && !isTicked_(r[CC.hide - 1]) && normalise_(r[CC.code - 1]) !== code) latest = at;
  });
  return latest;
}

/**
 * Saves the app's community events: "post" (a post or a reply), "react" (tap an emoji) and "unpost"
 * (someone deletes their own post, or a coach hides any post). Returns the new posts, for the email.
 */
function saveCommunity_(ss, client, events) {
  var sheet = communityTab_(ss);
  var rows = communityRows_(sheet);
  var byId = {};
  rows.forEach(function (p) { byId[p.id] = p; });
  var code = normalise_(client.Code), me = personId_(code, communitySalt_());
  var name = communityName_(client), coach = isCoach_(client.Type);
  var posted = [];
  events.forEach(function (ev) {
    if (ev.type === "post") {
      var id = clip_(ev.id, 40), text = clip_(ev.text, 2000).trim();
      var photo = ev.photo && !ev.parent ? communityPhotoOk_(ev.photo) : "";
      if ((!text && !photo) || byId[id]) return; // empty, or already saved
      var parent = byId[clip_(ev.parent, 40)];
      if (ev.parent && (!parent || parent.parent)) parent = null; // replies go on top-level posts only
      if (ev.parent && !parent) return;
      var row = [new Date(), cell_(name), cell_(text), parent ? cell_(parent.from + ": " + clip_(parent.text, 60) + (parent.text.length > 60 ? "…" : "")) : "",
        false, "", id, parent ? parent.id : "", "{}", code, photo ? "https://drive.google.com/file/d/" + photo + "/view" : ""];
      sheet.appendRow(row);
      var at = sheet.getLastRow();
      sheet.getRange(at, CC.hide).insertCheckboxes();
      byId[id] = { row: at, id: id, text: text, from: name, parent: parent ? parent.id : "", data: {}, code: code, photo: photo };
      // Who gets a notification: everyone for a new post; for a reply, whoever wrote the post or replied to it.
      var to = null;
      if (parent) {
        to = [parent.code];
        Object.keys(byId).forEach(function (k) { if (byId[k].parent === parent.id) to.push(byId[k].code); });
      }
      posted.push({ text: text || "📷 Photo", photo: photo, reply: parent ? parent.from + ": " + clip_(parent.text, 80) : "", to: to });
    } else if (ev.type === "react") {
      var p = byId[clip_(ev.post, 40)], e = String(ev.emoji || "");
      if (!p || COMMUNITY_REACTIONS.indexOf(e) === -1) return;
      var who = (p.data[e] || []).filter(function (x) { return x !== me; });
      if (ev.on) who.push(me);
      if (who.length) p.data[e] = who; else delete p.data[e];
      sheet.getRange(p.row, CC.reactions).setValue(reactionSummary_(p.data));
      sheet.getRange(p.row, CC.data).setValue(JSON.stringify(p.data));
    } else if (ev.type === "unpost") {
      var q = byId[clip_(ev.post, 40)];
      if (!q || (q.code !== code && !coach)) return; // clients can only delete their own posts
      sheet.getRange(q.row, CC.hide).setValue(true);
      if (q.code === code) sheet.getRange(q.row, CC.from).setValue(cell_(q.from + " (deleted it)"));
    }
  });
  return posted;
}

/** Emails you when a client posts, so you always know what's going up. */
function notifyCommunity_(ss, client, posts) {
  if (!posts.length || isCoach_(client.Type)) return;
  try {
    var to = Session.getEffectiveUser().getEmail();
    if (!to) return;
    var lines = posts.map(function (p) { return (p.reply ? "Reply to " + p.reply + "\n" : "") + p.text + (p.photo ? "\nPhoto: https://drive.google.com/file/d/" + p.photo + "/view" : ""); });
    MailApp.sendEmail(to, "ScoutCo: Lift Club Community post from " + communityName_(client),
      lines.join("\n\n") + "\n\nTo take a post down, tick Hide on the Lift Club Community tab (or tap Hide in your coach app):\n" + ss.getUrl());
  } catch (err) { /* email is a bonus; the post is already saved */ }
}

/** ScoutCo menu: makes the Lift Club Community tab. */
function setupCommunity() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = communityTab_(ss);
  communitySalt_();
  ss.setActiveSheet(sheet);
  SpreadsheetApp.getUi().alert("Done! The Lift Club Community tab is ready.\n\n" +
    "Every client and coach now has a Lift Club Community tab in their app where they can post, react and reply. " +
    "Each post shows up here, and you get an email when a client posts.\n\n" +
    "To take a post down, tick its Hide box (untick to bring it back), or tap Hide on the post in your coach app. " +
    "You can also delete the row.");
}

/* ------------------------------------------------------------------ */
/* Push notifications for the Lift Club Community, sent by OneSignal   */
/* (free). Your OneSignal App ID and API key go on the Settings tab.   */
/* ------------------------------------------------------------------ */

var PUSH_APP_SETTING = "OneSignal App ID";
var PUSH_KEY_SETTING = "OneSignal API key";
var APP_URL = "https://scoutco01.github.io/scoutco-app/";

/** Sends a notification through OneSignal to these people (personId_ values). Tapping it opens that tab of the app. Returns OneSignal's reply. */
function sendPush_(ss, ids, title, message, view, url) {
  var appId = setting_(ss, PUSH_APP_SETTING), key = setting_(ss, PUSH_KEY_SETTING);
  if (!appId || !key || !ids.length) return null;
  var res = UrlFetchApp.fetch("https://api.onesignal.com/notifications?c=push", {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: (/^(Key|Basic) /.test(key) ? "" : "Key ") + key },
    payload: JSON.stringify({
      app_id: appId, target_channel: "push", include_aliases: { external_id: ids },
      headings: { en: title }, contents: { en: clip_(message, 180) }, url: url || APP_URL + "?view=" + (view || "community")
    }),
    muteHttpExceptions: true
  });
  return { code: res.getResponseCode(), body: res.getContentText() };
}

/** After someone posts: a notification to everyone else (a new post), or to the people in that thread (a reply). */
function pushCommunity_(ss, client, posted) {
  if (!setting_(ss, PUSH_APP_SETTING) || !setting_(ss, PUSH_KEY_SETTING)) return;
  var salt = communitySalt_(), mine = normalise_(client.Code), name = communityName_(client);
  var everyone = readTab_(ss, CLIENTS_TAB).filter(function (c) { return normalise_(c.Code) && !isOff_(c.Active) && !isTeam_(c.Type); })
    .map(function (c) { return normalise_(c.Code); });
  posted.forEach(function (p) {
    var codes = (p.to || everyone).filter(function (c, i, all) { return c && c !== mine && all.indexOf(c) === i && everyone.indexOf(c) !== -1; });
    var ids = codes.map(function (c) { return personId_(c, salt); });
    sendPush_(ss, ids, "Lift Club Community", (p.to ? name + " replied: " : name + ": ") + p.text);
  });
}

/* ------------------------------------------------------------------ */
/* Weekly check-in reminders for online clients (Brisbane time).       */
/* Friday morning: "your check-in is open". Sunday afternoon: a        */
/* reminder, only to those who haven't sent this week's check-in.      */
/* Clients only get these if they turned notifications on in the app.  */
/* ------------------------------------------------------------------ */

var CHECKIN_TZ = "Australia/Brisbane";
var CHECKIN_REMINDERS = ["checkinFridayReminder", "checkinSundayReminder", "onCheckinEdit"];

/** The Monday of this week in Brisbane, as yyyy-mm-dd (the app keys check-ins the same way). */
function checkinWeekOf_() {
  var now = new Date(), day = +Utilities.formatDate(now, CHECKIN_TZ, "u"); // 1 = Monday ... 7 = Sunday
  return Utilities.formatDate(new Date(now.getTime() - (day - 1) * 864e5), CHECKIN_TZ, "yyyy-MM-dd");
}

/** Sends the check-in notification to active online clients (onlyMissing: just those who haven't done this week's). */
function sendCheckinReminders_(onlyMissing) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!setting_(ss, PUSH_APP_SETTING) || !setting_(ss, PUSH_KEY_SETTING)) return 0;
  var week = checkinWeekOf_(), done = {};
  if (onlyMissing) {
    rowsOf_(ss, CHECKINS_TAB, CHECKIN_HEADERS.length).forEach(function (r) { done[String(r[11])] = true; });
  }
  var salt = communitySalt_();
  var ids = readTab_(ss, CLIENTS_TAB).filter(function (c) {
    var code = normalise_(c.Code);
    return code && isOnline_(c.Type) && !isOff_(c.Active) && !done[code + "|" + week];
  }).map(function (c) { return personId_(c.Code, salt); });
  if (!ids.length) return 0;
  if (onlyMissing) sendPush_(ss, ids, "Don't forget your check-in", "Your weekly check-in closes tonight. It takes about a minute and Kirst reads every one.", "checkin");
  else sendPush_(ss, ids, "Your weekly check-in is open", "Tap to tell Kirst how your week went. It takes about a minute.", "checkin");
  return ids.length;
}

function checkinFridayReminder() { sendCheckinReminders_(false); }
function checkinSundayReminder() { sendCheckinReminders_(true); }

/** ScoutCo menu → Turn on check-in reminders. Safe to run again: it never makes two. */
function turnOnCheckinReminders() {
  removeCheckinReminders_();
  ScriptApp.newTrigger("checkinFridayReminder").timeBased()
    .onWeekDay(ScriptApp.WeekDay.FRIDAY).atHour(7).inTimezone(CHECKIN_TZ).create();
  ScriptApp.newTrigger("checkinSundayReminder").timeBased()
    .onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(17).inTimezone(CHECKIN_TZ).create();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ScriptApp.newTrigger("onCheckinEdit").forSpreadsheet(ss).onEdit().create();
  setupCheckinsTab_(ss);
  SpreadsheetApp.getUi().alert("Done! Online clients will get a notification:\n\n" +
    "• Friday about 7am: their weekly check-in is open\n" +
    "• Sunday about 5pm: a reminder, only if they haven't sent it yet\n\n" +
    "They also get a pop-up when they open the app on those days.\n\n" +
    "To ask someone to book a call, tick \"Send call link\" on their row of the Check-ins tab. They get a notification that opens your booking link, and a Book a check-in call button in their app." +
    (setting_(ss, PUSH_APP_SETTING) && setting_(ss, PUSH_KEY_SETTING) ? "" :
      "\n\nNote: your OneSignal App ID and API key aren't on the Settings tab yet, so only the pop-ups will work until they are."));
}

/**
 * Runs when you edit the sheet (switched on by Turn on check-in reminders).
 * Ticking "Send call link" on the Check-ins tab sends that client a notification
 * that opens your booking link. The tick box gets a note saying when it was sent.
 */
function onCheckinEdit(e) {
  var r = e && e.range, sheet = r && r.getSheet();
  if (!sheet || sheet.getName() !== CHECKINS_TAB || r.getLastColumn() < 13 || r.getColumn() > 13 || r.getLastRow() < 2) return;
  var ss = sheet.getParent(), url = setting_(ss, BOOKING_SETTING) || BOOKING_DEFAULT, salt = communitySalt_();
  var first = Math.max(r.getRow(), 2), n = r.getLastRow() - first + 1;
  var rows = sheet.getRange(first, 1, n, 13).getValues();
  rows.forEach(function (row, i) {
    var cell = sheet.getRange(first + i, 13);
    if (!isTicked_(row[12])) { if (cell.getNote()) cell.clearNote(); return; } // untick and tick again to resend
    if (cell.getNote()) return; // already sent for this tick
    var code = String(row[11]).split("|")[0];
    if (!code) return;
    var res = safely_(function () {
      return sendPush_(ss, [personId_(code, salt)], "Coach would like a call", "Tap to book a check-in call with Kirst.", "checkin", url);
    }, null);
    var ok = res && res.code === 200 && !/invalid_aliases|"errors"/.test(res.body);
    cell.setNote(ok ? "Call link sent " + Utilities.formatDate(new Date(), CHECKIN_TZ, "d/M/yyyy h:mm a")
      : "Notification not sent (their notifications may be off). The Book a check-in call button still shows in their app.");
  });
}

/** ScoutCo menu → Turn off check-in reminders (the in-app pop-ups still show). */
function turnOffCheckinReminders() {
  var n = removeCheckinReminders_();
  SpreadsheetApp.getUi().alert(n ? "Check-in notifications are turned off, including the Send call link notification. Clients still see the pop-ups and the Book a check-in call button in the app." : "Check-in notifications weren't turned on.");
}

function removeCheckinReminders_() {
  var n = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (CHECKIN_REMINDERS.indexOf(t.getHandlerFunction()) !== -1) { ScriptApp.deleteTrigger(t); n++; }
  });
  return n;
}

/** ScoutCo menu: adds the two OneSignal rows to the Settings tab. */
function setupPush() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = setupSettingsTab_(ss);
  var names = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), 1).getDisplayValues().map(function (r) { return String(r[0]).trim().toLowerCase(); });
  [PUSH_APP_SETTING, PUSH_KEY_SETTING].forEach(function (n) { if (names.indexOf(n.toLowerCase()) === -1) sheet.appendRow([n, ""]); });
  ss.setActiveSheet(sheet);
  SpreadsheetApp.getUi().alert("Nearly there! On the Settings tab, paste your OneSignal App ID and API key next to their names.\n\n" +
    "Then open your app, go to Lift Club Community, tap Turn on notifications, and come back here and run ScoutCo > Send me a test notification.");
}

/** ScoutCo menu: sends a test notification to every coach's phone. */
function testPush() {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), ui = SpreadsheetApp.getUi();
  if (!setting_(ss, PUSH_APP_SETTING) || !setting_(ss, PUSH_KEY_SETTING)) {
    ui.alert("First paste your OneSignal App ID and API key on the Settings tab (ScoutCo > Set up push notifications adds the rows).");
    return;
  }
  var salt = communitySalt_();
  var ids = readTab_(ss, CLIENTS_TAB).filter(function (c) { return normalise_(c.Code) && isCoach_(c.Type) && !isOff_(c.Active); })
    .map(function (c) { return personId_(c.Code, salt); });
  if (!ids.length) { ui.alert("No row on the Clients tab has the Type Coach, so there's no one to send it to."); return; }
  var r = sendPush_(ss, ids, "Lift Club Community", "Test notification. If you can see this, notifications are working! 🎉");
  var ok = r && r.code === 200 && !/"errors"/.test(r.body);
  if (r && r.code === 200 && /invalid_aliases|not subscribed/i.test(r.body)) {
    ui.alert("OneSignal is connected, but your phone isn't signed up for notifications yet.\n\n" +
      "Open your app, go to Lift Club Community and tap Turn on notifications (on iPhone, open the app from your home screen first). Then try this again.");
    return;
  }
  ui.alert(ok ? "Sent! It should pop up on your phone in a few seconds.\n\nNothing showing? Check you tapped Turn on notifications in the Lift Club Community tab of your app, on that phone."
    : "OneSignal didn't send it. Check the App ID and API key on the Settings tab.\n\nWhat OneSignal said: " + (r ? r.code + " " + clip_(r.body, 300) : "no reply"));
}

/* ------------------------------------------------------------------ */
/* Videos. You send a client a video from their session, and clients  */
/* send you form videos of their back squat, deadlift and bench press. */
/* The files go into a "ScoutCo videos" folder in your Google Drive.   */
/* ------------------------------------------------------------------ */

var VIDEOS_TAB = "Videos";
var VIDEO_HEADERS = ["Uploaded", "Client", "Type", "Lift", "Note", "Reply from Kirst", "Hide", "Video", "File ID", "ID", "Code", "Replied"];
// [column, 1-based]. The tab is created with these, in this order.
var VC = { at: 1, client: 2, type: 3, lift: 4, note: 5, reply: 6, hide: 7, link: 8, file: 9, id: 10, code: 11, replied: 12 };
var VIDEO_FROM_COACH = "From Kirst";
var VIDEO_FORM = "Form check";
var VIDEO_LIFTS = ["Back squat", "Deadlift", "Bench press"];
var VIDEO_FOLDER = "ScoutCo videos";
var VIDEO_CHUNK = 8 * 1024 * 1024;        // the app sends videos in 8 MB pieces (Drive needs multiples of 256 KB)
var VIDEO_MAX = 500 * 1024 * 1024;        // biggest video the app accepts
var VIDEO_SHOW = 150;                     // newest videos sent to your coach app

/** The Videos tab, created the first time it's needed. */
function videosTab_(ss) {
  var sheet = ss.getSheetByName(VIDEOS_TAB);
  if (sheet) return sheet;
  sheet = ss.insertSheet(VIDEOS_TAB);
  sheet.appendRow(VIDEO_HEADERS);
  styleHeader_(sheet, VIDEO_HEADERS.length);
  sheet.setColumnWidth(VC.at, 130);
  sheet.setColumnWidth(VC.client, 140);
  sheet.setColumnWidth(VC.type, 100);
  sheet.setColumnWidth(VC.lift, 110);
  sheet.setColumnWidth(VC.note, 260);
  sheet.setColumnWidth(VC.reply, 300);
  sheet.setColumnWidth(VC.hide, 60);
  sheet.setColumnWidth(VC.link, 260);
  sheet.getRange(2, VC.at, sheet.getMaxRows() - 1, 1).setNumberFormat("dd/mm/yyyy h:mm am/pm");
  sheet.getRange(2, VC.note, sheet.getMaxRows() - 1, 2).setWrap(true);
  sheet.getRange(1, VC.reply).setNote("Type a reply to a client's form video here and it shows under the video in their app (or reply from the Videos tab of your coach app).");
  sheet.getRange(1, VC.hide).setBackground("#fecaca").setNote("Tick to take a video out of the app. The file stays in your Drive.");
  sheet.hideColumns(VC.file, 4); // File ID, ID, Code, Replied: the app needs these, you don't
  return sheet;
}

/** The "ScoutCo videos" folder in your Drive (made the first time). Only you can open it. */
function videoFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty("videoFolder");
  if (id) {
    try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (err) { /* deleted: make a new one */ }
  }
  var found = DriveApp.getFoldersByName(VIDEO_FOLDER);
  var folder = found.hasNext() ? found.next() : DriveApp.createFolder(VIDEO_FOLDER);
  props.setProperty("videoFolder", folder.getId());
  return folder;
}

function videoLift_(s) {
  s = String(s || "").trim().toLowerCase();
  for (var i = 0; i < VIDEO_LIFTS.length; i++) if (VIDEO_LIFTS[i].toLowerCase() === s) return VIDEO_LIFTS[i];
  return "";
}

/** Active, non-coach client whose community id matches (the coach app picks clients by this id, never by code). */
function clientByPersonId_(ss, pid) {
  var salt = communitySalt_(), list = readTab_(ss, CLIENTS_TAB);
  for (var i = 0; i < list.length; i++) {
    var c = list[i];
    if (normalise_(c.Code) && !isOff_(c.Active) && !isCoach_(c.Type) && !isTeam_(c.Type) && personId_(c.Code, salt) === String(pid || "")) return c;
  }
  return null;
}

/**
 * Uploads come in pieces, because a phone video is far bigger than one message can carry.
 *   start:  the app says what's coming; Drive gives us an upload address, kept here for 6 hours
 *   chunk:  one piece of the video, passed straight on to Drive
 *   status: after a dropped connection, how much Drive already has, so the app can carry on
 */
function handleVideo_(ss, client, v) {
  if (!v || typeof v !== "object") return { error: "Bad request" };
  var cache = CacheService.getScriptCache();
  var me = normalise_(client.Code);

  if (v.op === "photo") return { ok: true, file: saveCommunityPhoto_(client, v) };
  if (v.op === "pdfile") return savePdFile_(ss, client, v);

  if (v.op === "start") {
    var size = Math.floor(Number(v.size) || 0);
    if (size <= 0) return { error: "That video looks empty." };
    if (size > VIDEO_MAX) return { error: "That video is too big. Trim it to under " + Math.round(VIDEO_MAX / 1048576) + " MB and try again." };
    var mime = /^video\/[a-z0-9.+-]+$/i.test(String(v.mime || "")) ? String(v.mime) : "video/mp4";
    var job = { code: me, size: size, mime: mime, note: clip_(v.note, 1000).trim() };
    if (isCoach_(client.Type)) {
      var to = clientByPersonId_(ss, v.to);
      if (!to) return { error: "Pick a client to send it to." };
      job.kind = VIDEO_FROM_COACH; job.to = normalise_(to.Code); job.toName = String(to.Name || to.Code);
      job.lift = clip_(v.lift, 60).trim();
    } else {
      job.kind = VIDEO_FORM; job.to = me; job.toName = String(client.Name || client.Code);
      job.lift = videoLift_(v.lift);
      if (!job.lift) return { error: "Form videos are for back squat, deadlift and bench press." };
    }
    var ext = (/\.([a-z0-9]{2,4})$/i.exec(String(v.name || "")) || [, mime.split("/")[1] === "quicktime" ? "mov" : "mp4"])[1].toLowerCase();
    var stamp = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), "yyyy-MM-dd HHmm");
    var fileName = [job.toName, stamp, job.kind === VIDEO_FORM ? job.lift + " form check" : (job.lift || "session")].join(" - ") + "." + ext;
    var res = UrlFetchApp.fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id", {
      method: "post",
      contentType: "application/json; charset=UTF-8",
      // Origin lets the phone send the pieces straight to Drive (much faster than through this script).
      headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken(), "X-Upload-Content-Type": mime, "X-Upload-Content-Length": String(size),
        Origin: APP_URL.replace(/^(https:\/\/[^\/]+).*$/, "$1") },
      payload: JSON.stringify({ name: fileName, mimeType: mime, parents: [videoFolder_().getId()] }),
      muteHttpExceptions: true
    });
    var url = header_(res, "Location");
    if (res.getResponseCode() !== 200 || !url) return { error: "Google Drive didn't take the video (" + res.getResponseCode() + "). Try again soon." };
    job.url = String(url);
    var upload = Utilities.getUuid();
    cache.put("video:" + upload, JSON.stringify(job), 21600);
    // url: only this person's app gets it, and it only works for this one upload.
    return { ok: true, upload: upload, chunk: VIDEO_CHUNK, url: job.url };
  }

  var raw = cache.get("video:" + String(v.upload || ""));
  if (!raw) return { error: "That upload timed out. Please try again.", restart: true };
  var j = JSON.parse(raw);
  if (j.code !== me) return { error: "Bad request" };

  if (v.op === "status") {
    var st = UrlFetchApp.fetch(j.url, { method: "put", headers: { "Content-Range": "bytes */" + j.size }, payload: "", muteHttpExceptions: true, followRedirects: false });
    return videoProgress_(ss, j, st, v.upload);
  }

  if (v.op === "chunk") {
    var start = Math.floor(Number(v.start) || 0);
    var bytes = Utilities.base64Decode(String(v.data || ""));
    var end = start + bytes.length - 1;
    var last = end + 1 === j.size;
    if (start < 0 || !bytes.length || end >= j.size || (!last && bytes.length % (256 * 1024) !== 0)) return { error: "Bad request" };
    var put = UrlFetchApp.fetch(j.url, {
      method: "put",
      contentType: j.mime,
      headers: { "Content-Range": "bytes " + start + "-" + end + "/" + j.size },
      payload: bytes,
      muteHttpExceptions: true,
      followRedirects: false
    });
    return videoProgress_(ss, j, put, v.upload);
  }
  return { error: "Bad request" };
}

/** A reply header, whatever case the server wrote its name in. */
function header_(res, name) {
  var h = res.getAllHeaders(), want = name.toLowerCase();
  for (var k in h) if (k.toLowerCase() === want) return String(Array.isArray(h[k]) ? h[k][0] : h[k]);
  return "";
}

/** Reads Drive's answer: 308 means "send the next piece", 200/201 means the video is all there. */
function videoProgress_(ss, j, res, upload) {
  var code = res.getResponseCode();
  if (code === 308) {
    var range = header_(res, "Range");
    var m = /-(\d+)\s*$/.exec(range);
    return { ok: true, next: m ? Number(m[1]) + 1 : 0 };
  }
  if (code === 200 || code === 201) {
    var fileId = "";
    try { fileId = JSON.parse(res.getContentText()).id || ""; } catch (err) { /* handled below */ }
    if (!fileId) return { error: "Drive saved it but didn't say where. Check the ScoutCo videos folder." };
    CacheService.getScriptCache().remove("video:" + upload);
    return { ok: true, done: true, video: finishVideo_(ss, j, fileId) };
  }
  if (code === 404 || code === 410) return { error: "That upload timed out. Please try again.", restart: true };
  return { error: "Google Drive had a hiccup (" + code + ").", retry: true };
}

/** The video is in Drive: let the app play it, add it to the Videos tab, and let the right person know. */
function finishVideo_(ss, j, fileId) {
  var link = "https://drive.google.com/file/d/" + fileId + "/view";
  var shared = true;
  try {
    var file = DriveApp.getFileById(fileId);
    // "Anyone with the link can view" is what lets the app play it without a Google sign-in.
    // The link is long and random, and only this client's app (and yours) is ever given it.
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    file.setDescription(j.kind + " for " + j.toName + (j.lift ? " (" + j.lift + ")" : "") + (j.note ? ": " + j.note : ""));
  } catch (err) { shared = false; }
  var id = "v" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sheet = videosTab_(ss);
    sheet.appendRow([new Date(), cell_(j.toName), j.kind, cell_(j.lift), cell_(j.note), "", false, link, fileId, id, j.to, ""]);
    sheet.getRange(sheet.getLastRow(), VC.hide).insertCheckboxes();
  } finally {
    lock.releaseLock();
  }
  var who = readTab_(ss, CLIENTS_TAB).filter(function (c) { return normalise_(c.Code) === j.to; })[0] || { Name: j.toName, Code: j.to };
  if (j.kind === VIDEO_FORM) {
    try {
      var to = Session.getEffectiveUser().getEmail();
      if (to) MailApp.sendEmail(to, "ScoutCo: " + j.lift.toLowerCase() + " form video from " + j.toName,
        (j.note ? j.toName + " says: " + j.note + "\n\n" : "") + "Watch it: " + link +
        "\n\nReply from the Videos tab of your coach app, or type it in the Reply from Kirst column on the Videos tab:\n" + ss.getUrl());
    } catch (err) { /* email is a bonus */ }
    safely_(function () {
      var salt = communitySalt_();
      var coaches = readTab_(ss, CLIENTS_TAB).filter(function (c) { return normalise_(c.Code) && isCoach_(c.Type) && !isOff_(c.Active); })
        .map(function (c) { return personId_(c.Code, salt); });
      sendPush_(ss, coaches, "New form video", communityName_(who) + " sent a " + j.lift.toLowerCase() + " video for you to check", "videos");
    }, null);
  } else {
    safely_(function () {
      sendPush_(ss, [personId_(j.to, communitySalt_())], "New video from Kirst", "Kirst sent you a video" + (j.lift ? " of your " + j.lift.toLowerCase() : " from your session") + ". Tap to watch.", "videos");
    }, null);
  }
  return { id: id, at: Date.now(), kind: j.kind === VIDEO_FORM ? "form" : "coach", lift: j.lift, note: j.note, reply: "", file: fileId, shared: shared,
    client: j.toName, who: personId_(j.to, communitySalt_()) };
}

/** Videos for the app: a client gets their own, the coach gets everyone's (newest first). */
function videosFor_(ss, code, coach) {
  var sheet = ss.getSheetByName(VIDEOS_TAB);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, VIDEO_HEADERS.length).getValues();
  var salt = coach ? communitySalt_() : "", ids = {};
  var out = [];
  rows.forEach(function (r) {
    var rc = normalise_(r[VC.code - 1]), file = text_(r[VC.file - 1]);
    if (!file || !rc || isTicked_(r[VC.hide - 1])) return;
    if (!coach && rc !== code) return;
    var v = { id: text_(r[VC.id - 1]), at: r[VC.at - 1] instanceof Date ? r[VC.at - 1].getTime() : 0,
      kind: text_(r[VC.type - 1]) === VIDEO_FORM ? "form" : "coach", lift: text_(r[VC.lift - 1]), note: text_(r[VC.note - 1]),
      reply: text_(r[VC.reply - 1]), file: file };
    if (coach) { v.client = text_(r[VC.client - 1]); v.who = ids[rc] || (ids[rc] = personId_(rc, salt)); }
    out.push(v);
  });
  out.sort(function (a, b) { return b.at - a.at; });
  return coach ? out.slice(0, VIDEO_SHOW) : out;
}

/** From the app: your reply to a form video, or taking a video down. */
function saveVideoEvent_(ss, client, ev) {
  var sheet = ss.getSheetByName(VIDEOS_TAB);
  if (!sheet || sheet.getLastRow() < 2) return;
  var ids = sheet.getRange(2, VC.id, sheet.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); });
  var at = ids.indexOf(String(ev.video || ""));
  if (at === -1) return;
  var row = at + 2, coach = isCoach_(client.Type);
  var rowCode = normalise_(sheet.getRange(row, VC.code).getValue());
  if (ev.type === "videoreply") {
    if (!coach) return;
    var text = clip_(ev.text, 2000).trim();
    sheet.getRange(row, VC.reply).setValue(cell_(text));
    sheet.getRange(row, VC.replied).setValue(new Date());
    if (text) return { to: rowCode, lift: text_(sheet.getRange(row, VC.lift).getValue()) };
  } else if (ev.type === "videohide") {
    if (!coach && rowCode !== normalise_(client.Code)) return; // clients can only take down their own
    sheet.getRange(row, VC.hide).setValue(true);
    try { DriveApp.getFileById(text_(sheet.getRange(row, VC.file).getValue())).setTrashed(true); } catch (err) { /* already gone */ }
  }
}

/** ScoutCo menu: makes the Videos tab and the Drive folder (and asks Google for permission to use your Drive). */
function setupVideos() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = videosTab_(ss);
  var folder = videoFolder_();
  communitySalt_();
  ss.setActiveSheet(sheet);
  SpreadsheetApp.getUi().alert("Done! Videos are ready.\n\n" +
    "Send a client a video: open your coach app, go to the Videos tab, pick the client and choose a video.\n\n" +
    "Form checks: on back squat, deadlift and bench press, clients now have a \"Send Kirst a form video\" button. " +
    "You get an email, and the video shows on the Videos tab of your coach app where you can watch it and reply.\n\n" +
    "Every video is saved in the \"" + folder.getName() + "\" folder in your Google Drive and listed on this Videos tab. " +
    "Tick Hide to take one out of the app.");
}

/* ------------------------------------------------------------------ */
/* Lift Club photos. The app shrinks a photo, sends it in one go, and  */
/* it's saved in a "ScoutCo Lift Club photos" folder in your Drive.    */
/* ------------------------------------------------------------------ */

function photoId_(v) {
  var m = /[-\w]{20,}/.exec(String(v || "").replace(/^.*\/d\//, ""));
  return m ? m[0] : "";
}

function communityPhotoFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty("communityPhotoFolder");
  if (id) {
    try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (err) { /* deleted: make a new one */ }
  }
  var found = DriveApp.getFoldersByName(COMMUNITY_PHOTO_FOLDER);
  var folder = found.hasNext() ? found.next() : DriveApp.createFolder(COMMUNITY_PHOTO_FOLDER);
  props.setProperty("communityPhotoFolder", folder.getId());
  return folder;
}

/** Saves a photo for a Lift Club post and returns its Drive file id. Everyone in the Lift Club can see it once it's posted. */
function saveCommunityPhoto_(client, v) {
  var mime = /^image\/(jpeg|png|webp)$/.test(String(v.mime || "")) ? String(v.mime) : "image/jpeg";
  var bytes = Utilities.base64Decode(String(v.data || ""));
  if (!bytes.length || bytes.length > COMMUNITY_PHOTO_MAX) throw new Error("That photo is too big.");
  var stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd HHmm");
  var file = communityPhotoFolder_().createFile(Utilities.newBlob(bytes, mime, communityName_(client) + " - " + stamp + "." + mime.split("/")[1]));
  // "Anyone with the link" so the app can show it without a Google sign-in.
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return file.getId();
}

/** Only photos sent through the app (so they're in the Lift Club photos folder) can go on a post. */
function communityPhotoOk_(id) {
  id = photoId_(id);
  if (!id) return "";
  return safely_(function () {
    var want = communityPhotoFolder_().getId(), parents = DriveApp.getFileById(id).getParents();
    while (parents.hasNext()) if (parents.next().getId() === want) return id;
    return "";
  }, "");
}

/* ------------------------------------------------------------------ */
/* Client agreements: you fill in a row, tick "Send to app", and the   */
/* client reads and signs it in their app. They only sign once.        */
/* ------------------------------------------------------------------ */

var AGREEMENTS_TAB = "Agreements";
var AGREEMENT_HEADERS = ["Client", "Agreement", "Start date", "Session day and time", "Price per block", "Payment", "Under 18",
  "Send to app", "Status", "Signed by", "Signed on", "Photos and videos", "Parent or guardian", "Relationship",
  "Parent phone and email", "Emergency contact", "Copy of agreement", "PDF", "ID"];
var AGREEMENT_FOLDER = "ScoutCo agreements";
var AGREEMENT_TYPES = ["Face to face weekly", "Face to face fortnightly", "Online", "Online Coaching (Foundation)", "Lift Club", "Jr Lift Club"];
var AGREEMENT_PAYMENTS = ["Upfront invoice (bank transfer)", "Weekly via Acuity", "Fortnightly via Acuity", "Monthly via Acuity",
  "Weekly via Stripe link", "Fortnightly via Stripe link", "Monthly via Stripe link"];

/** ScoutCo menu → Set up agreements. Safe to run again: it only adds what's missing. */
function setupAgreements() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(AGREEMENTS_TAB);
  if (!sheet) {
    sheet = ss.insertSheet(AGREEMENTS_TAB);
    sheet.getRange(1, 1, 1, AGREEMENT_HEADERS.length).setValues([AGREEMENT_HEADERS]);
    styleHeader_(sheet, AGREEMENT_HEADERS.length);
  }
  var n = sheet.getMaxRows() - 1;
  agreementLists_(sheet);
  var clients = ss.getSheetByName(CLIENTS_TAB);
  if (clients) {
    var nameCol = clients.getRange(1, 1, 1, clients.getLastColumn()).getValues()[0]
      .map(function (h) { return String(h).trim().toLowerCase(); }).indexOf("name") + 1;
    if (nameCol) sheet.getRange(2, 1, n, 1).setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInRange(clients.getRange(2, nameCol, clients.getMaxRows() - 1, 1), true).setAllowInvalid(true).build());
  }
  sheet.getRange(2, 3, n, 1).setNumberFormat("dd/mm/yyyy");
  sheet.getRange(2, 7, n, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(["No", "Yes"], true).setAllowInvalid(true).build());
  sheet.getRange(2, 8, n, 1).insertCheckboxes();
  sheet.getRange(2, 9, n, AGREEMENT_HEADERS.length - 8).setBackground("#f3f4f6");
  sheet.getRange(2, 11, n, 1).setNumberFormat("dd/mm/yyyy h:mm am/pm");
  sheet.getRange(1, 9).setNote("Grey columns fill in by themselves when the client signs in the app.");
  sheet.setFrozenRows(1);
  sheet.setColumnWidth(1, 160).setColumnWidth(2, 170).setColumnWidth(4, 170).setColumnWidth(6, 200).setColumnWidth(17, 260);
  setupRenewals_(ss);
  ss.setActiveSheet(sheet);
  SpreadsheetApp.getUi().alert("Done! To send a client their agreement:\n\n" +
    "1. Add a row on the Agreements tab: pick the client, the agreement type, start date, session day and time (face to face only), price per block, how they'll pay, and whether they're under 18.\n" +
    "2. Tick \"Send to app\".\n\n" +
    "Next time they open the app they'll see \"Your agreement is ready to sign\". When they sign, the grey columns fill in (including a full copy of what they agreed to), a PDF is saved in the \"ScoutCo agreements\" folder in your Drive, and you get an email.\n\n" +
    "Clients only sign once. It carries over each time their block renews.\n\n" +
    "Renewals: about 3 weeks before a client's block ends, add a row on the Renewals tab (client, next block start date, session time, price, payment) and tick \"Send to app\". " +
    "They see \"Your next block is coming up\" with the details and the date to tell you if they want to stop, and tap Got it. Nothing to sign.");
}

/** The Agreement type and Payment drop-downs on the Agreements tab. */
function agreementLists_(sheet) {
  var n = Math.max(sheet.getMaxRows() - 1, 1);
  var list = function (vals) { return SpreadsheetApp.newDataValidation().requireValueInList(vals, true).setAllowInvalid(true).build(); };
  sheet.getRange(2, 2, n, 1).setDataValidation(list(AGREEMENT_TYPES));
  sheet.getRange(2, 6, n, 1).setDataValidation(list(AGREEMENT_PAYMENTS));
}

/** The columns of the Agreements tab, found by heading so you can move them around. */
function agreementCols_(sheet) {
  var h = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function (x) { return String(x).trim().toLowerCase(); });
  var out = { width: h.length };
  AGREEMENT_HEADERS.forEach(function (name) { out[name] = h.indexOf(name.toLowerCase()) + 1; });
  return out;
}

/** The newest agreement sent to this client (by name), or null. Gives it an ID the first time. */
function agreementFor_(ss, client) {
  var sheet = ss.getSheetByName(AGREEMENTS_TAB);
  if (!sheet || sheet.getLastRow() < 2) return null;
  var c = agreementCols_(sheet);
  if (!c.Client || !c["Send to app"] || !c.ID) return null;
  var name = String(client.Name || "").trim().toLowerCase();
  if (!name) return null;
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, c.width);
  var vals = rows.getValues(), shown = rows.getDisplayValues();
  var at = -1;
  for (var i = vals.length - 1; i >= 0; i--) {
    if (String(vals[i][c.Client - 1]).trim().toLowerCase() === name && vals[i][c["Send to app"] - 1] === true) { at = i; break; }
  }
  if (at < 0) return null;
  var v = vals[at], d = shown[at], row = at + 2;
  var get = function (col) { return c[col] ? String(d[c[col] - 1] || "").trim() : ""; };
  var id = c.ID ? String(v[c.ID - 1] || "").trim() : "";
  var status = get("Status");
  if (!id) {
    id = Utilities.getUuid().slice(0, 8);
    sheet.getRange(row, c.ID).setValue(id);
  }
  if (!status && c.Status) sheet.getRange(row, c.Status).setValue("Waiting to sign");
  var start = c["Start date"] ? toDate_(v[c["Start date"] - 1]) : null;
  var price = get("Price per block");
  if (/^\d/.test(price)) price = "$" + price;
  var signedOn = c["Signed on"] ? v[c["Signed on"] - 1] : "";
  return {
    id: id,
    type: get("Agreement"),
    start: start ? Utilities.formatDate(start, ss.getSpreadsheetTimeZone(), "d MMMM yyyy") : get("Start date"),
    time: get("Session day and time"),
    price: price,
    payment: get("Payment"),
    under18: /^y/i.test(get("Under 18")),
    signed: /^signed/i.test(status),
    signedBy: get("Signed by"),
    signedOn: signedOn instanceof Date ? signedOn.getTime() : 0,
    media: get("Photos and videos")
  };
}

/** Saves a client's signature on their agreement row. Returns what to email you, or null. */
function saveAgreement_(ss, client, ev) {
  var sheet = ss.getSheetByName(AGREEMENTS_TAB);
  if (!sheet || sheet.getLastRow() < 2) return null;
  var c = agreementCols_(sheet);
  if (!c.ID || !c.Client) return null;
  var vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, c.width).getValues();
  var name = String(client.Name || "").trim().toLowerCase();
  for (var i = 0; i < vals.length; i++) {
    if (String(vals[i][c.ID - 1]).trim() !== String(ev.key || "") || String(vals[i][c.Client - 1]).trim().toLowerCase() !== name) continue;
    if (c.Status && /^signed/i.test(String(vals[i][c.Status - 1]))) return null; // already signed: keep the first signature
    var row = i + 2;
    var set = function (col, value) { if (c[col]) sheet.getRange(row, c[col]).setValue(value); };
    var signedBy = clip_(ev.name, 200).trim();
    set("Status", "Signed");
    set("Signed by", cell_(signedBy));
    set("Signed on", new Date());
    set("Photos and videos", cell_(clip_(ev.media, 200)));
    set("Parent or guardian", cell_(clip_(ev.parentName, 200)));
    set("Relationship", cell_(clip_(ev.relationship, 200)));
    set("Parent phone and email", cell_(clip_(ev.parentContact, 200)));
    set("Emergency contact", cell_(clip_(ev.emergency, 200)));
    if (c["Copy of agreement"]) sheet.getRange(row, c["Copy of agreement"]).setValue(cell_(clip_(ev.text, 40000))).setWrap(false);
    return { name: client.Name || signedBy, signedBy: signedBy, media: clip_(ev.media, 200), text: clip_(ev.text, 40000), row: row };
  }
  return null;
}

/** Saves a PDF of each signed agreement in your Drive, links it on the row, and emails you a copy. */
function notifyAgreement_(ss, signed) {
  signed.forEach(function (s) {
    var pdf = null;
    try { pdf = agreementPdf_(ss, s); } catch (err) { /* the row still has the full copy */ }
    try {
      var to = Session.getEffectiveUser().getEmail();
      if (!to) return;
      var opts = pdf ? { attachments: [pdf.getAs("application/pdf")] } : {};
      MailApp.sendEmail(to, "ScoutCo: " + s.name + " signed their agreement",
        s.name + " signed their ScoutCo agreement in the app.\n\nPhotos and videos: " + s.media +
        "\n\nIt's saved on the Agreements tab:\n" + ss.getUrl() +
        (pdf ? "\n\nThe PDF is attached and saved in the \"" + AGREEMENT_FOLDER + "\" folder in your Google Drive." : "") +
        "\n\n---------- What they agreed to ----------\n\n" + s.text, opts);
    } catch (err) { /* email is a bonus; the signature is already saved */ }
  });
}

/** The "ScoutCo agreements" folder in your Drive (made the first time). Only you can open it. */
function agreementFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty("agreementFolder");
  if (id) {
    try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (err) { /* deleted: make a new one */ }
  }
  var found = DriveApp.getFoldersByName(AGREEMENT_FOLDER);
  var folder = found.hasNext() ? found.next() : DriveApp.createFolder(AGREEMENT_FOLDER);
  props.setProperty("agreementFolder", folder.getId());
  return folder;
}

/** Makes "Agreement - <name> - <date>.pdf" from the words the client agreed to, and links it on their row. */
function agreementPdf_(ss, s) {
  var tz = ss.getSpreadsheetTimeZone(), now = new Date();
  var h = function (t) { return String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); };
  var lines = String(s.text || "").split("\n"), body = "", inList = false;
  lines.forEach(function (line, i) {
    var isItem = /^- /.test(line);
    if (inList && !isItem) { body += "</ul>"; inList = false; }
    if (i === 0) body += "<h1>" + h(line) + "</h1>";
    else if (isItem) { if (!inList) { body += "<ul>"; inList = true; } body += "<li>" + h(line.slice(2)) + "</li>"; }
    else if (/^\d+\. /.test(line) || line === "Parent or guardian consent") body += "<h2>" + h(line) + "</h2>";
    else if (line.trim()) body += "<p>" + h(line) + "</p>";
  });
  if (inList) body += "</ul>";
  var html = '<html><body style="font-family:Arial,sans-serif;font-size:11pt;color:#111;line-height:1.4">' + body +
    '<p style="margin-top:24px;color:#555">Signed in the ScoutCo app on ' + h(Utilities.formatDate(now, tz, "d MMMM yyyy 'at' h:mm a")) + ".</p></body></html>";
  var name = "Agreement - " + String(s.name).replace(/[\\\/:*?"<>|]/g, "") + " - " + Utilities.formatDate(now, tz, "yyyy-MM-dd") + ".pdf";
  var file = agreementFolder_().createFile(Utilities.newBlob(html, "text/html", "agreement.html").getAs("application/pdf").setName(name));

  var sheet = ss.getSheetByName(AGREEMENTS_TAB);
  if (sheet && s.row) {
    var c = agreementCols_(sheet);
    var col = c.PDF;
    if (!col) { // tab made before PDFs: add the column on the end
      col = sheet.getLastColumn() + 1;
      sheet.getRange(1, col).setValue("PDF").setFontWeight("bold").setBackground("#ede9fe");
    }
    sheet.getRange(s.row, col).setFormula('=HYPERLINK("' + file.getUrl() + '","Open PDF")');
  }
  return file;
}

/* Renewal notices: you fill in a row before a client's next block and tick "Send to app".
   They see "Your next block is coming up" in their app and tap "Got it". No signing needed. */

var RENEWALS_TAB = "Renewals";
var RENEWAL_HEADERS = ["Client", "Next block starts", "Session day and time", "Price per block", "Payment", "Send to app", "Status", "Seen on", "ID"];

function setupRenewals_(ss) {
  var sheet = ss.getSheetByName(RENEWALS_TAB);
  if (!sheet) {
    sheet = ss.insertSheet(RENEWALS_TAB);
    sheet.getRange(1, 1, 1, RENEWAL_HEADERS.length).setValues([RENEWAL_HEADERS]);
    styleHeader_(sheet, RENEWAL_HEADERS.length);
  }
  var n = sheet.getMaxRows() - 1;
  var clients = ss.getSheetByName(CLIENTS_TAB);
  if (clients) {
    var nameCol = clients.getRange(1, 1, 1, clients.getLastColumn()).getValues()[0]
      .map(function (h) { return String(h).trim().toLowerCase(); }).indexOf("name") + 1;
    if (nameCol) sheet.getRange(2, 1, n, 1).setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInRange(clients.getRange(2, nameCol, clients.getMaxRows() - 1, 1), true).setAllowInvalid(true).build());
  }
  sheet.getRange(2, 2, n, 1).setNumberFormat("dd/mm/yyyy");
  sheet.getRange(2, 5, n, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(AGREEMENT_PAYMENTS, true).setAllowInvalid(true).build());
  sheet.getRange(2, 6, n, 1).insertCheckboxes();
  sheet.getRange(2, 7, n, 3).setBackground("#f3f4f6");
  sheet.getRange(2, 8, n, 1).setNumberFormat("dd/mm/yyyy h:mm am/pm");
  sheet.getRange(1, 7).setNote("Grey columns fill in by themselves when the client taps Got it in the app.");
  sheet.setFrozenRows(1);
  sheet.setColumnWidth(1, 160).setColumnWidth(3, 170).setColumnWidth(5, 200);
  return sheet;
}

/** This client's renewal notice for a block that hasn't started yet, or null. */
function renewalFor_(ss, client) {
  var sheet = ss.getSheetByName(RENEWALS_TAB);
  if (!sheet || sheet.getLastRow() < 2) return null;
  var h = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function (x) { return String(x).trim().toLowerCase(); });
  var c = {}; RENEWAL_HEADERS.forEach(function (name) { c[name] = h.indexOf(name.toLowerCase()) + 1; });
  if (!c.Client || !c["Send to app"] || !c.ID || !c["Next block starts"]) return null;
  var name = String(client.Name || "").trim().toLowerCase();
  if (!name) return null;
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, h.length);
  var vals = rows.getValues(), shown = rows.getDisplayValues();
  var now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  var tz = ss.getSpreadsheetTimeZone();
  for (var i = vals.length - 1; i >= 0; i--) {
    var v = vals[i], d = shown[i];
    if (String(v[c.Client - 1]).trim().toLowerCase() !== name || v[c["Send to app"] - 1] !== true) continue;
    var start = toDate_(v[c["Next block starts"] - 1]);
    if (!start || start < today) continue; // that block has started, so the notice is done
    var get = function (col) { return c[col] ? String(d[c[col] - 1] || "").trim() : ""; };
    var id = String(v[c.ID - 1] || "").trim();
    if (!id) { id = Utilities.getUuid().slice(0, 8); sheet.getRange(i + 2, c.ID).setValue(id); }
    var status = get("Status");
    if ((!status || /^draft/i.test(status)) && c.Status) sheet.getRange(i + 2, c.Status).setValue("Waiting");
    var price = get("Price per block");
    if (/^\d/.test(price)) price = "$" + price;
    var replyBy = new Date(start.getFullYear(), start.getMonth(), start.getDate() - 15);
    return {
      id: id,
      start: Utilities.formatDate(start, tz, "d MMMM yyyy"),
      replyBy: Utilities.formatDate(replyBy, tz, "d MMMM yyyy"),
      time: get("Session day and time"),
      price: price,
      payment: get("Payment"),
      seen: /^got it/i.test(status)
    };
  }
  return null;
}

/** The client tapped "Got it" on their renewal notice. */
function saveRenewalSeen_(ss, client, ev) {
  var sheet = ss.getSheetByName(RENEWALS_TAB);
  if (!sheet || sheet.getLastRow() < 2) return;
  var h = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function (x) { return String(x).trim().toLowerCase(); });
  var cId = h.indexOf("id") + 1, cName = h.indexOf("client") + 1, cStatus = h.indexOf("status") + 1, cSeen = h.indexOf("seen on") + 1;
  if (!cId || !cName) return;
  var vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, h.length).getValues();
  var name = String(client.Name || "").trim().toLowerCase();
  for (var i = 0; i < vals.length; i++) {
    if (String(vals[i][cId - 1]).trim() !== String(ev.key || "") || String(vals[i][cName - 1]).trim().toLowerCase() !== name) continue;
    if (cStatus) sheet.getRange(i + 2, cStatus).setValue("Got it");
    if (cSeen && !vals[i][cSeen - 1]) sheet.getRange(i + 2, cSeen).setValue(new Date());
    return;
  }
}

/**
 * Works out when each client's next 12-week block starts (from the start date on their
 * Agreements row, every 12 weeks after that). Within 4 weeks of it, adds a draft row on the
 * Renewals tab (copying their last time, price and payment) with "Send to app" unticked,
 * so you only check it and tick. Type "Not renewing" in a row's Status to skip that client.
 * Returns [{ name, start, sendBy, status }] for the Monday email.
 */
function renewalsDue_(ss) {
  var agSheet = ss.getSheetByName(AGREEMENTS_TAB), rnSheet = ss.getSheetByName(RENEWALS_TAB);
  if (!agSheet || !rnSheet || agSheet.getLastRow() < 2) return [];
  var tz = ss.getSpreadsheetTimeZone();
  var now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  var day = 864e5, key = function (d) { return Utilities.formatDate(d, tz, "yyyy-MM-dd"); };
  var active = {};
  readTab_(ss, CLIENTS_TAB).forEach(function (c) {
    if (String(c.Code || "").trim() && !isOff_(c.Active) && !isCoach_(c.Type)) active[String(c.Name || "").trim().toLowerCase()] = String(c.Name || "").trim();
  });

  // Each client's agreement: first block start and their details.
  var ac = agreementCols_(agSheet), people = {};
  agSheet.getRange(2, 1, agSheet.getLastRow() - 1, ac.width).getValues().forEach(function (r) {
    var nm = String(r[ac.Client - 1] || "").trim().toLowerCase();
    var start = ac["Start date"] ? toDate_(r[ac["Start date"] - 1]) : null;
    if (!active[nm] || !start || (ac.Status && /not renewing|ended|stopped/i.test(String(r[ac.Status - 1])))) return;
    people[nm] = { start: start, time: r[ac["Session day and time"] - 1], price: r[ac["Price per block"] - 1], payment: r[ac.Payment - 1], stop: false, sent: {} };
  });

  // Renewal rows already there: which blocks are covered, and the latest details to copy.
  var rh = rnSheet.getRange(1, 1, 1, rnSheet.getLastColumn()).getValues()[0].map(function (x) { return String(x).trim().toLowerCase(); });
  var rc = {}; RENEWAL_HEADERS.forEach(function (n) { rc[n] = rh.indexOf(n.toLowerCase()) + 1; });
  if (rnSheet.getLastRow() >= 2) {
    rnSheet.getRange(2, 1, rnSheet.getLastRow() - 1, rh.length).getValues().forEach(function (r) {
      var p = people[String(r[rc.Client - 1] || "").trim().toLowerCase()];
      var s = toDate_(r[rc["Next block starts"] - 1]);
      if (!p || !s) return;
      var status = rc.Status ? String(r[rc.Status - 1] || "") : "";
      if (/not renewing|ended|stopped/i.test(status)) p.stop = true;
      p.sent[key(s)] = r[rc["Send to app"] - 1] === true ? (/^got it/i.test(status) ? "Seen" : "Sent") : "Draft";
      if (!p.lastRow || s > p.lastRow) { p.lastRow = s; p.time = r[rc["Session day and time"] - 1] || p.time; p.price = r[rc["Price per block"] - 1] || p.price; p.payment = r[rc.Payment - 1] || p.payment; }
    });
  }

  var out = [], add = [];
  Object.keys(people).forEach(function (nm) {
    var p = people[nm];
    if (p.stop) return;
    var s0 = new Date(p.start.getFullYear(), p.start.getMonth(), p.start.getDate());
    var k = Math.floor((today - s0) / (84 * day)) + 1;
    if (k < 1) return; // first block hasn't started yet
    var next = new Date(s0.getFullYear(), s0.getMonth(), s0.getDate() + 84 * k);
    var left = Math.round((next - today) / day);
    if (left > 28) return;
    var state = p.sent[key(next)];
    // Also count a row typed a few days either side of the worked-out date.
    if (!state) Object.keys(p.sent).forEach(function (d) { if (Math.abs(new Date(d) - next) <= 7 * day) state = p.sent[d]; });
    if (!state) {
      add.push([active[nm], next, p.time || "", p.price || "", p.payment || "", false]);
      state = "Draft";
    }
    if (state === "Draft") {
      out.push({ name: active[nm], start: next, sendBy: new Date(next.getFullYear(), next.getMonth(), next.getDate() - 21) });
    }
  });
  if (add.length) {
    var lock = LockService.getScriptLock();
    if (lock.tryLock(10000)) {
      try {
        add.forEach(function (row) {
          var r = rnSheet.getLastRow() + 1, vals = [];
          for (var i = 0; i < rh.length; i++) vals.push("");
          vals[rc.Client - 1] = row[0]; vals[rc["Next block starts"] - 1] = row[1];
          if (rc["Session day and time"]) vals[rc["Session day and time"] - 1] = row[2];
          if (rc["Price per block"]) vals[rc["Price per block"] - 1] = row[3];
          if (rc.Payment) vals[rc.Payment - 1] = row[4];
          if (rc.Status) vals[rc.Status - 1] = "Draft: check and tick Send to app";
          rnSheet.getRange(r, 1, 1, rh.length).setValues([vals]);
          if (rc["Send to app"]) rnSheet.getRange(r, rc["Send to app"]).insertCheckboxes().setValue(false);
        });
      } finally { lock.releaseLock(); }
    }
  }
  return out.sort(function (a, b) { return a.start - b.start; });
}

/* ------------------------------------------------------------------ */
/* Coach message reactions: clients tap 👍 ❤️ 💪 🔥 🙌 on the message    */
/* you write for them (Message column on Clients) to show they've seen */
/* it. Their pick lands in the Reaction | Reacted on | Reacted to       */
/* columns, and shows on the Clients tab of your coach app.             */
/* ------------------------------------------------------------------ */

/** This client's reaction to their current Message, or null (none yet, or the message has changed since). */
function reactionFor_(c) {
  var emoji = text_(c.Reaction), msg = text_(c.Message);
  if (!emoji || !msg || text_(c["Reacted to"]) !== msg) return null;
  return { emoji: emoji, at: text_(c["Reacted on"]) };
}

/** Where the reaction columns are on the Clients tab (1-based). With add, adds any that are missing at the end. */
function reactionCols_(sheet, add) {
  if (!sheet) return null;
  var lastCol = Math.max(sheet.getLastColumn(), 1);
  var h = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (x) { return String(x).trim().toLowerCase(); });
  var out = { code: h.indexOf("code") + 1, message: h.indexOf("message") + 1 };
  var next = h.length;
  while (next > 0 && !h[next - 1]) next--; // first column after the last heading
  REACTION_HEADERS.forEach(function (name, i) {
    var at = h.indexOf(name.toLowerCase()) + 1;
    if (!at && add) {
      at = ++next;
      if (at > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), at - sheet.getMaxColumns());
      sheet.getRange(1, at).setValue(name).setFontWeight("bold").setBackground("#ede9fe");
      if (i === 1 && sheet.getMaxRows() > 1) sheet.getRange(2, at, sheet.getMaxRows() - 1, 1).setNumberFormat("d mmm h:mm am/pm");
    }
    out[["emoji", "on", "to"][i]] = at;
  });
  return out;
}

/** A client tapped a reaction on their coach message (emoji "" means they took it off). */
function saveMessageReaction_(ss, client, ev) {
  var emoji = String(ev.emoji || "");
  if (emoji && MESSAGE_REACTIONS.indexOf(emoji) === -1) return;
  var sheet = ss.getSheetByName(CLIENTS_TAB);
  var c = reactionCols_(sheet, true);
  if (!c || !c.code || !c.message) return;
  var values = sheet.getDataRange().getDisplayValues();
  var code = normalise_(client.Code);
  for (var i = 1; i < values.length; i++) {
    if (normalise_(values[i][c.code - 1]) !== code) continue;
    var msg = text_(values[i][c.message - 1]);
    // You've changed the message since they reacted, so this reaction was for the old one.
    if (!msg || msg !== text_(ev.msg)) return;
    sheet.getRange(i + 1, c.emoji).setValue(emoji);
    sheet.getRange(i + 1, c.on).setValue(emoji ? new Date() : "");
    sheet.getRange(i + 1, c.to).setValue(emoji ? cell_(msg) : "");
    return;
  }
}

/** When you change someone's Message on the Clients tab, their old reaction clears. */
function clearReactionsOnEdit_(e) {
  var sheet = e && e.range && e.range.getSheet();
  if (!sheet || sheet.getName() !== CLIENTS_TAB) return;
  var c = reactionCols_(sheet, false);
  if (!c || !c.message || !c.emoji) return;
  if (e.range.getColumn() > c.message || e.range.getLastColumn() < c.message) return;
  var start = Math.max(e.range.getRow(), 2), end = e.range.getLastRow();
  if (end < start) return;
  var n = end - start + 1;
  var msgs = sheet.getRange(start, c.message, n, 1).getDisplayValues();
  var tos = c.to ? sheet.getRange(start, c.to, n, 1).getDisplayValues() : null;
  for (var i = 0; i < n; i++) {
    if (tos && text_(tos[i][0]) === text_(msgs[i][0])) continue; // same message, keep it
    [c.emoji, c.on, c.to].forEach(function (col) { if (col) sheet.getRange(start + i, col).setValue(""); });
  }
}

/* ------------------------------------------------------------------ */
/* Coaching enquiries: the expression of interest forms. Online        */
/* (eoi.html) and face to face (face-to-face.html) both go on the      */
/* "Enquiries" tab, with a Type column, and Kirst gets an email with   */
/* all the answers.                                                    */
/* ------------------------------------------------------------------ */

var ENQUIRIES_TAB = "Enquiries";
var OLD_ONLINE_TAB = "Online enquiries";      // before 26/10/2026: copied into Enquiries the first time
var OLD_F2F_TAB = "Face-to-face enquiries";   // before 26/10/2026: renamed to Enquiries
var ENQUIRY_FOLDER = "ScoutCo enquiries"; // in your Drive, with an "Online" and a "Face to face" folder inside
var ENQUIRY_STATUSES = ["New", "Contacted", "Chat booked", "Signed up", "Not going ahead"];

function saveEnquiry_(ss, eoi) {
  if (eoi.website) return { ok: true }; // a spam bot filled in the hidden box
  var answers = (eoi.answers || []).slice(0, 120).filter(function (a) { return a && a.length >= 3; }).map(function (a) {
    return [clip_(a[0], 60).trim(), clip_(a[1], 80).trim(), clip_(a[2], 3000).trim()];
  });
  var get = function (label) { for (var i = 0; i < answers.length; i++) if (answers[i][1] === label) return answers[i][2]; return ""; };
  var name = get("Name"), email = get("Email");
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Please fill in your name and email." };
  var f2f = /face/i.test(String(eoi.type || ""));
  var tabName = ENQUIRIES_TAB;
  answers.unshift(["About you", "Type", f2f ? "Face to face" : "Online"]);
  var kind = f2f ? "face-to-face coaching" : "online coaching";
  var pkg = get("Package");

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  var sheet, row;
  try {
    sheet = enquirySheet_(ss);
    // One column per question, found by heading. New questions get a new column at the end.
    var lastCol = Math.max(sheet.getLastColumn(), 3);
    var heads = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
    var vals = [new Date(), "New", ""];
    answers.forEach(function (a) {
      var at = heads.indexOf(a[1]);
      if (at < 0) {
        heads.push(a[1]); at = heads.length - 1;
        sheet.getRange(1, at + 1).setValue(a[1]).setFontWeight("bold").setBackground("#ede9fe");
      }
      vals[at] = a[1] === "Mobile" && a[2] ? "'" + a[2] : cell_(a[2]); // keeps the 0 on the front of a mobile number
    });
    for (var i = 0; i < heads.length; i++) if (vals[i] === undefined) vals[i] = "";
    row = sheet.getLastRow() + 1;
    sheet.getRange(row, 1, 1, vals.length).setValues([vals]);
    sheet.getRange(row, 4, 1, Math.max(vals.length - 3, 1)).setWrap(false);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }

  // Save a PDF of their answers in your Drive and link it on the row.
  var pdf = null;
  try { pdf = enquiryPdf_(sheet, row, name, answers, f2f); } catch (err) { /* the enquiry is already saved */ }

  // Email Kirst every answer, grouped by section.
  try {
    var to = Session.getEffectiveUser().getEmail();
    if (to) {
      var text = [], html = [], section = "";
      answers.forEach(function (a) {
        if (!a[2]) return;
        if (a[0] !== section) {
          section = a[0];
          text.push("\n" + section.toUpperCase());
          html.push('<h3 style="margin:18px 0 6px;color:#7D4FB3;font-size:15px;text-transform:uppercase;letter-spacing:.05em">' + esc_(section) + "</h3>");
        }
        var flag = /^APSS/.test(a[1]) && a[2] === "Yes";
        text.push(a[1] + ": " + a[2] + (flag ? "  <-- YES" : ""));
        html.push('<p style="margin:4px 0"><b>' + esc_(a[1]) + ":</b> " +
          (flag ? '<b style="color:#c0262d">Yes</b>' : esc_(a[2]).replace(/\n/g, "<br>")) + "</p>");
      });
      var apssYes = answers.some(function (a) { return /^APSS/.test(a[1]) && a[2] === "Yes"; });
      var top = (apssYes ? "Heads up: they answered YES to at least one health screening question.\n" : "") +
        "Reply to this email to write straight back to " + name + ".";
      var link = ss.getUrl() + "#gid=" + sheet.getSheetId();
      var mail = {
        to: to,
        replyTo: email,
        subject: "ScoutCo: " + kind + " enquiry from " + name + (pkg && pkg !== "Not sure yet" ? " (" + pkg + ")" : ""),
        body: top + "\n" + text.join("\n") + "\n\nAll enquiries are on the " + tabName + " tab:\n" + link,
        htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px;color:#1a1a1a">' +
          (apssYes ? '<p style="background:#fde8e8;color:#8a1c1c;padding:10px 12px;border-radius:8px"><b>Heads up:</b> they answered yes to at least one health screening question.</p>' : "") +
          '<p style="color:#5f5f5f">Reply to this email to write straight back to ' + esc_(name) + ".</p>" + html.join("") +
          '<p style="margin-top:20px"><a href="' + link + '">Open the ' + tabName + ' tab</a></p></div>'
      };
      if (pdf) mail.attachments = [pdf.getBlob()];
      MailApp.sendEmail(mail);
      // A short thank you to them, from you.
      MailApp.sendEmail({
        to: email,
        replyTo: to,
        name: "ScoutCo",
        subject: "Thanks for your interest in ScoutCo " + kind,
        body: "Hi " + name.split(/\s+/)[0] + ",\n\nThanks for filling in the " + kind + " form. We'll read through your answers and be in touch soon to have a chat about your goals" +
          (f2f ? " and find you a session time" : "") + ".\n\n" +
          "If you have any questions in the meantime, just reply to this email.\n\nThe ScoutCo team\nhttps://www.scoutco.com.au/"
      });
    }
  } catch (err) { /* email is a bonus; the enquiry is already saved */ }
  return { ok: true };
}

/** The Enquiries tab. The first time, it takes over the old Face-to-face enquiries tab
 *  (or makes a new one) and copies in every row from the old Online enquiries tab. */
function enquirySheet_(ss) {
  var sheet = ss.getSheetByName(ENQUIRIES_TAB);
  if (sheet) return sheet;
  var f2fOld = ss.getSheetByName(OLD_F2F_TAB);
  if (f2fOld) {
    sheet = f2fOld.setName(ENQUIRIES_TAB);
    sheet.insertColumnBefore(4);
    sheet.getRange(1, 4).setValue("Type").setFontWeight("bold").setBackground("#ede9fe");
    if (sheet.getLastRow() > 1) sheet.getRange(2, 4, sheet.getLastRow() - 1, 1).setValue("Face to face");
  } else {
    sheet = ss.insertSheet(ENQUIRIES_TAB);
    sheet.getRange(1, 1, 1, 4).setValues([["Received", "Status", "Kirst's notes", "Type"]]);
    styleHeader_(sheet, 4);
    sheet.setFrozenColumns(3);
    sheet.setColumnWidth(1, 130).setColumnWidth(2, 130).setColumnWidth(3, 220);
    sheet.getRange("A2:A").setNumberFormat("dd/mm/yyyy h:mm am/pm");
    sheet.getRange("B2:B").setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(ENQUIRY_STATUSES, true).setAllowInvalid(true).build());
  }
  var old = ss.getSheetByName(OLD_ONLINE_TAB);
  if (old && old.getLastRow() > 1) {
    var oc = old.getLastColumn(), on = old.getLastRow() - 1;
    var oldHeads = old.getRange(1, 1, 1, oc).getValues()[0].map(function (h) { return String(h).trim(); });
    var oldVals = old.getRange(2, 1, on, oc).getValues(), oldForms = old.getRange(2, 1, on, oc).getFormulas();
    var heads = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 4)).getValues()[0].map(function (h) { return String(h).trim(); });
    var rows = oldVals.map(function (r, i) {
      var out = [];
      out[heads.indexOf("Type")] = "Online";
      oldHeads.forEach(function (h, c) {
        if (!h) return;
        var at = heads.indexOf(h);
        if (at < 0) {
          heads.push(h); at = heads.length - 1;
          sheet.getRange(1, at + 1).setValue(h).setFontWeight("bold").setBackground("#ede9fe");
        }
        var v = oldForms[i][c] || r[c];
        out[at] = h === "Mobile" && v !== "" ? "'" + v : v;
      });
      return out;
    });
    rows = rows.map(function (r) { for (var i = 0; i < heads.length; i++) if (r[i] === undefined) r[i] = ""; return r.slice(0, heads.length); });
    var start = sheet.getLastRow() + 1;
    sheet.getRange(start, 1, rows.length, heads.length).setValues(rows);
    sheet.getRange(start, 4, rows.length, heads.length - 3).setWrap(false);
    sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).sort(1); // oldest first
    old.setName(OLD_ONLINE_TAB + " (copied to Enquiries)");
  }
  return sheet;
}

/** Makes "<name> - <date>.pdf" of every answer in ScoutCo enquiries > Online or Face to face, and links it on their row. */
function enquiryPdf_(sheet, row, name, answers, f2f) {
  var tz = Session.getScriptTimeZone(), now = new Date();
  var html = ['<div style="font-family:Arial,sans-serif;font-size:12px;color:#1a1a1a">',
    '<h1 style="font-size:20px;margin:0 0 4px">' + esc_(name) + '</h1>',
    '<p style="color:#5f5f5f;margin:0 0 10px">' + (f2f ? "Face-to-face" : "Online") + " coaching enquiry, received " +
      Utilities.formatDate(now, tz, "d MMMM yyyy, h:mm a") + "</p>"];
  var section = "";
  answers.forEach(function (a) {
    if (!a[2]) return;
    if (a[0] !== section) {
      section = a[0];
      html.push('<h3 style="margin:16px 0 4px;color:#7D4FB3;font-size:13px;text-transform:uppercase">' + esc_(section) + "</h3>");
    }
    var flag = /^APSS/.test(a[1]) && a[2] === "Yes";
    html.push('<p style="margin:3px 0"><b>' + esc_(a[1]) + ":</b> " +
      (flag ? '<b style="color:#c0262d">Yes</b>' : esc_(a[2]).replace(/\n/g, "<br>")) + "</p>");
  });
  html.push("</div>");
  var fileName = String(name).replace(/[\\\/:*?"<>|]/g, "") + " - " + Utilities.formatDate(now, tz, "yyyy-MM-dd") + ".pdf";
  var file = enquiryFolder_(f2f).createFile(Utilities.newBlob(html.join(""), "text/html", "enquiry.html").getAs("application/pdf").setName(fileName));

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var lastCol = sheet.getLastColumn();
    var heads = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
    var col = heads.indexOf("PDF") + 1;
    if (!col) {
      col = lastCol + 1;
      sheet.getRange(1, col).setValue("PDF").setFontWeight("bold").setBackground("#ede9fe");
    }
    sheet.getRange(row, col).setFormula('=HYPERLINK("' + file.getUrl() + '","Open PDF")');
  } finally {
    lock.releaseLock();
  }
  return file;
}

/** ScoutCo enquiries > Online, or ScoutCo enquiries > Face to face, in your Drive (made the first time). Only you can open them. */
function enquiryFolder_(f2f) {
  var props = PropertiesService.getScriptProperties();
  var key = f2f ? "enquiryFolderF2F" : "enquiryFolderOnline";
  var id = props.getProperty(key);
  if (id) {
    try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (err) { /* deleted: make a new one */ }
  }
  var found = DriveApp.getFoldersByName(ENQUIRY_FOLDER);
  var top = found.hasNext() ? found.next() : DriveApp.createFolder(ENQUIRY_FOLDER);
  var sub = f2f ? "Face to face" : "Online";
  var inside = top.getFoldersByName(sub);
  var folder = inside.hasNext() ? inside.next() : top.createFolder(sub);
  props.setProperty(key, folder.getId());
  return folder;
}

function esc_(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/* ------------------------------------------------------------------ */
/* Group classes (Lift Club, Jr Lift Club): class members don't get a  */
/* program. They see the workout name for each week and react to it.   */
/* ------------------------------------------------------------------ */

var CLASS_WORKOUTS_TAB = "Class workouts";
// The app only reads these columns, by heading. Anything else on the tab (Focus, Kit, Bars and so on) stays private.
var CLASS_WORKOUT_HEADERS = ["Class", "Date", "Workout", "Type", "Intensity"];
var CLASS_FEEDBACK_TAB = "Class feedback";
var CLASS_FEEDBACK_HEADERS = ["Updated", "Class", "Class date", "Workout", "Client", "Reaction", "Comment", "Key"];
var CLASS_NAMES = ["Lift Club", "Jr Lift Club"];
// What class members can tap after a workout. Kept in step with CLASS_REACTIONS in app.js.
var CLASS_REACTIONS = [["🔥", "Loved it"], ["💪", "Just right"], ["🥵", "Tough"], ["😎", "Too easy"]];

/** A Clients row whose Type says "Lift Club" or "Class" (e.g. "Jr Lift Club") is a group class member. */
function isClass_(type) { return /lift club|\bclass\b/i.test(String(type || "")) && !isCoach_(type); }

/** Which class they're in: the Program column if it's filled in, otherwise their Type. */
function className_(client) {
  return String(client.Program || "").trim() || String(client.Type || "").trim();
}

function classKey_(s) { return String(s || "").trim().toLowerCase().replace(/\s+/g, " "); }

/** The workouts written for one class, oldest first: [{ key, start (the class date, yyyy-MM-dd), workout, type, intensity, noClass }]. */
function classWorkouts_(ss, name) {
  var tz = ss.getSpreadsheetTimeZone(), want = classKey_(name), out = [], perWeek = {};
  readTab_(ss, CLASS_WORKOUTS_TAB).forEach(function (r) {
    if (classKey_(r.Class) !== want) return;
    var workout = text_(r.Workout), d = toDate_(r.Date || r["Week starting"]);
    if (!workout || !d) return;
    var start = Utilities.formatDate(d, tz, "yyyy-MM-dd");
    var n = perWeek[start] = (perWeek[start] || 0) + 1;
    // A "NO CLASS THIS WEEK" row marks a break: it shows as a break, with nothing to react to.
    out.push({ key: start + (n > 1 ? "#" + n : ""), start: start, workout: workout, type: text_(r.Type),
      intensity: text_(r.Intensity), noClass: /^no class/i.test(workout) });
  });
  return out.sort(function (a, b) { return a.key < b.key ? -1 : a.key > b.key ? 1 : 0; });
}

/** What a class member's app gets: the weekly workouts, everyone's reaction counts, and their own reaction and comment. */
function classFor_(ss, client, code) {
  var name = className_(client);
  var weeks = classWorkouts_(ss, name);
  var counts = {}, mine = {}, prefix = normalise_(code) + "|";
  rowsOf_(ss, CLASS_FEEDBACK_TAB, CLASS_FEEDBACK_HEADERS.length).forEach(function (r) {
    if (classKey_(r[1]) !== classKey_(name)) return;
    var key = String(r[7]), wk = key.split("|").slice(2).join("|"), emoji = text_(r[5]);
    if (emoji) { var c = counts[wk] = counts[wk] || {}; c[emoji] = (c[emoji] || 0) + 1; }
    if (key.indexOf(prefix) === 0) mine[wk] = { emoji: emoji, comment: text_(r[6]) };
  });
  weeks.forEach(function (w) { w.counts = counts[w.key] || {}; w.mine = mine[w.key] || null; });
  return { name: name, weeks: weeks, reactions: CLASS_REACTIONS.map(function (x) { return { emoji: x[0], label: x[1] }; }) };
}

/** Saves a class member's reaction and comment on a week's workout (one row per person per workout). Returns what to email you, or null. */
function saveClassReaction_(ss, client, ev, cache) {
  if (!isClass_(client.Type)) return null;
  var name = className_(client);
  var wk = clip_(ev.key, 40);
  var w = classWorkouts_(ss, name).filter(function (x) { return x.key === wk; })[0];
  if (!w || w.noClass) return null;
  var emoji = CLASS_REACTIONS.some(function (x) { return x[0] === ev.emoji; }) ? ev.emoji : "";
  var comment = clip_(ev.comment, 2000).trim();
  if (!cache.sheet) {
    cache.sheet = classFeedbackTab_(ss);
    cache.keys = cache.sheet.getRange(1, 8, Math.max(cache.sheet.getLastRow(), 1), 1).getValues().map(function (r) { return String(r[0]); });
  }
  var key = normalise_(client.Code) + "|" + classKey_(name) + "|" + wk;
  var at = cache.keys.indexOf(key);
  var before = at > 0 ? text_(cache.sheet.getRange(at + 1, 7).getValue()) : "";
  var row = [new Date(), cell_(name), Utilities.parseDate(w.start, ss.getSpreadsheetTimeZone(), "yyyy-MM-dd"), cell_(w.workout),
    cell_(client.Name || client.Code), emoji, cell_(comment), key];
  if (!emoji && !comment) {
    if (at > 0) cache.sheet.getRange(at + 1, 6, 1, 2).clearContent(); // took their reaction off
    return null;
  }
  if (at > 0) cache.sheet.getRange(at + 1, 1, 1, row.length).setValues([row]);
  else { cache.sheet.appendRow(row); cache.keys.push(key); }
  return comment && comment !== before ? { cls: name, workout: w.workout, start: w.start, emoji: emoji, comment: comment } : null;
}

/** Emails you when a class member writes a comment on a workout. */
function notifyClass_(ss, client, items) {
  try {
    var to = Session.getEffectiveUser().getEmail();
    if (!to) return;
    var lines = items.map(function (c) {
      return c.cls + " · " + c.workout + " (" + c.start + ")" + (c.emoji ? " " + c.emoji : "") + "\n" + c.comment;
    });
    MailApp.sendEmail(to, "ScoutCo: class notes from " + (client.Name || "a class member"),
      lines.join("\n\n") + "\n\nAll class feedback is on the Class feedback tab:\n" + ss.getUrl());
  } catch (err) { /* email is a bonus; the feedback is already saved */ }
}

function classFeedbackTab_(ss) {
  var sheet = tab_(ss, CLASS_FEEDBACK_TAB, CLASS_FEEDBACK_HEADERS);
  sheet.getRange("A2:A").setNumberFormat("dd/mm/yyyy");
  sheet.getRange("C2:C").setNumberFormat("dd/mm/yyyy");
  return sheet;
}

/** Last 7 days of class feedback for the Monday email: one line per workout, plus each comment. */
function classFeedbackSummary_(ss, since) {
  var tz = ss.getSpreadsheetTimeZone(), byWorkout = {}, order = [];
  rowsOf_(ss, CLASS_FEEDBACK_TAB, CLASS_FEEDBACK_HEADERS.length).forEach(function (r) {
    if (!(r[0] instanceof Date) || r[0] < since) return;
    var start = r[2] instanceof Date ? Utilities.formatDate(r[2], tz, "d MMM") : text_(r[2]);
    var k = text_(r[1]) + " · " + text_(r[3]) + " (" + start + ")";
    if (!byWorkout[k]) { byWorkout[k] = { counts: {}, comments: [] }; order.push(k); }
    var emoji = text_(r[5]), comment = text_(r[6]);
    if (emoji) byWorkout[k].counts[emoji] = (byWorkout[k].counts[emoji] || 0) + 1;
    if (comment) byWorkout[k].comments.push(text_(r[4]) + ': "' + clip_(comment, 200) + '"');
  });
  return order.map(function (k) {
    var c = byWorkout[k].counts;
    var tally = Object.keys(c).map(function (e) { return e + " " + c[e]; }).join("  ");
    return k + (tally ? ": " + tally : "") + (byWorkout[k].comments.length ? ". " + byWorkout[k].comments.join(" ") : "");
  });
}

/** ScoutCo menu → Set up group classes. Safe to run again: it only adds what's missing. */
function setupClasses() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(CLASS_WORKOUTS_TAB);
  if (!sheet) {
    sheet = ss.insertSheet(CLASS_WORKOUTS_TAB);
    sheet.getRange(1, 1, 1, CLASS_WORKOUT_HEADERS.length).setValues([CLASS_WORKOUT_HEADERS]);
    styleHeader_(sheet, CLASS_WORKOUT_HEADERS.length);
    sheet.setColumnWidth(1, 140).setColumnWidth(2, 120).setColumnWidth(3, 200).setColumnWidth(4, 200).setColumnWidth(5, 160);
    sheet.setFrozenRows(1);
  }
  var n = Math.max(sheet.getMaxRows() - 1, 1);
  sheet.getRange(2, 1, n, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(CLASS_NAMES, true).setAllowInvalid(true).build());
  sheet.getRange(2, 2, n, 1).setNumberFormat("dd/mm/yyyy");
  sheet.getRange(1, 2).setNote("The date of the class, e.g. 10/11/2026. Class members can react to the workout from that day on.");
  classFeedbackTab_(ss).setColumnWidth(4, 220).setColumnWidth(7, 380);
  // The class agreement types and payment options on the Agreements tab.
  var ag = ss.getSheetByName(AGREEMENTS_TAB);
  if (ag) { agreementLists_(ag); setupRenewals_(ss); }
  ss.setActiveSheet(sheet);
  SpreadsheetApp.getUi().alert("Done! To set up a group class member:\n\n" +
    "1. Clients tab: add them with ScoutCo → Add a new client, then type \"Lift Club\" or \"Jr Lift Club\" in their Type column and clear their Program column. " +
    "Put the class day and time in their Sessions column (e.g. Wednesdays 5pm).\n\n" +
    "2. Class workouts tab: one row per class. Pick the class, type the date (e.g. 10/11/2026), the workout name (e.g. Atlas), the type (e.g. Technique) and the intensity (e.g. Low). Type NO CLASS THIS WEEK as the workout for a break. Members only see these five columns, so you can add your own columns after them.\n\n" +
    "Class members see this week's workout at the top of their app, and the other weeks underneath. From the day of the class, they can tap a reaction and leave a comment. " +
    "Everything lands on the Class feedback tab, and you get an email when someone writes a comment.\n\n" +
    "3. Agreements: pick \"Lift Club\" or \"Jr Lift Club\" as the agreement type, and $240 as the price per block.");
}

/* ------------------------------------------------------------------ */
/* Nutrition questionnaire: you add a row on the Nutrition tab and     */
/* tick "Send to app", like agreements. The client fills it in in      */
/* their app. Their answers land on the row, with the calorie and      */
/* macro numbers worked out for you, and you get an email (and a PDF   */
/* in the "ScoutCo nutrition" folder in your Drive).                   */
/* ------------------------------------------------------------------ */

var NUTRITION_TAB = "Nutrition";
// The rest of the columns (one per question) are added after these the first time someone answers.
var NUTRITION_HEADERS = ["Client", "Send to app", "Status", "Answered on", "Kirst's notes", "Heads up", "Suggested calories",
  "Maintenance (TDEE)", "BMR", "Protein (g)", "Carbs (g)", "Fat (g)", "Loss per week (kg)", "Weeks to goal", "Calculations", "PDF", "ID", "Strategy link"];
var NUTRITION_FOLDER = "ScoutCo nutrition";
// The 5 standard activity levels (Harris-Benedict multipliers). Kept in step with NUTRITION_ACTIVITY in app.js.
var NUTRITION_ACTIVITY = [
  ["Sedentary", 1.2], ["Lightly active", 1.375], ["Moderately active", 1.55], ["Very active", 1.725], ["Extra active", 1.9]];

/** ScoutCo menu → Set up nutrition questionnaire. Safe to run again: it only adds what's missing. */
function setupNutrition() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(NUTRITION_TAB);
  if (!sheet) {
    sheet = ss.insertSheet(NUTRITION_TAB);
    sheet.getRange(1, 1, 1, NUTRITION_HEADERS.length).setValues([NUTRITION_HEADERS]);
    styleHeader_(sheet, NUTRITION_HEADERS.length);
  }
  // Older Nutrition tabs don't have the Strategy link column yet: add it straight after ID.
  var nc = nutritionCols_(sheet);
  if (!nc["Strategy link"] && nc.ID) {
    sheet.insertColumnAfter(nc.ID);
    sheet.getRange(1, nc.ID + 1).setValue("Strategy link").setFontWeight("bold");
    nc = nutritionCols_(sheet);
  }
  var n = Math.max(sheet.getMaxRows() - 1, 1);
  var clients = ss.getSheetByName(CLIENTS_TAB);
  if (clients) {
    var nameCol = clients.getRange(1, 1, 1, clients.getLastColumn()).getValues()[0]
      .map(function (h) { return String(h).trim().toLowerCase(); }).indexOf("name") + 1;
    if (nameCol) sheet.getRange(2, 1, n, 1).setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInRange(clients.getRange(2, nameCol, clients.getMaxRows() - 1, 1), true).setAllowInvalid(true).build());
  }
  sheet.getRange(2, 2, n, 1).insertCheckboxes();
  sheet.getRange(2, 3, n, 2).setBackground("#f3f4f6");
  sheet.getRange(2, 6, n, NUTRITION_HEADERS.length - 5).setBackground("#f3f4f6");
  sheet.getRange(2, 4, n, 1).setNumberFormat("dd/mm/yyyy h:mm am/pm");
  if (nc["Strategy link"]) {
    sheet.getRange(2, nc["Strategy link"], n, 1).setBackground("#eef6e8");
    sheet.getRange(1, nc["Strategy link"]).setNote("Paste a Google Drive link to their Nutrition Strategy PDF here " +
      "(in Drive: Share → General access → Anyone with the link → Copy link). It shows as a button on their Nutrition tab.");
    sheet.setColumnWidth(nc["Strategy link"], 240);
  }
  sheet.getRange(1, 3).setNote("Grey columns fill in by themselves when the client sends their answers.");
  sheet.getRange(1, 15).setNote("How the numbers were worked out. Change their weight, height, activity level or goal in the answer columns, " +
    "then click the row and use ScoutCo → Recalculate nutrition numbers.");
  sheet.setFrozenRows(1);
  sheet.setFrozenColumns(1);
  sheet.setColumnWidth(1, 160).setColumnWidth(5, 220).setColumnWidth(6, 260).setColumnWidth(15, 320);
  ss.setActiveSheet(sheet);
  SpreadsheetApp.getUi().alert("Done! To send a client the nutrition questionnaire:\n\n" +
    "1. Add a row on the Nutrition tab and pick the client.\n" +
    "2. Tick \"Send to app\".\n\n" +
    "Next time they open the app they'll see \"Your nutrition questionnaire is ready\". It takes them about 10 minutes.\n\n" +
    "When they send it, the grey columns fill in: their answers, a heads up about anything to be careful with, and the calorie and macro numbers. " +
    "You get an email with everything, and a PDF is saved in the \"" + NUTRITION_FOLDER + "\" folder in your Drive.\n\n" +
    "To send them their Nutrition Strategy PDF: put it in Google Drive, Share it as \"Anyone with the link\", copy the link and paste it " +
    "in the green Strategy link column on their row. It shows as a button on their Nutrition tab.\n\n" +
    "Want them to do it again later (say, in 12 weeks)? Add a new row for them and tick Send to app.");
}

/** The columns of the Nutrition tab, found by heading. */
function nutritionCols_(sheet) {
  var h = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function (x) { return String(x).trim(); });
  var lower = h.map(function (x) { return x.toLowerCase(); });
  var out = { heads: h, width: h.length };
  NUTRITION_HEADERS.forEach(function (name) { out[name] = lower.indexOf(name.toLowerCase()) + 1; });
  return out;
}

/** The newest questionnaire sent to this client (by name), or null. Gives it an ID the first time. */
function nutritionFor_(ss, client) {
  var sheet = ss.getSheetByName(NUTRITION_TAB);
  if (!sheet || sheet.getLastRow() < 2) return null;
  var c = nutritionCols_(sheet);
  if (!c.Client || !c["Send to app"] || !c.ID) return null;
  var name = String(client.Name || "").trim().toLowerCase();
  if (!name) return null;
  var vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, c.width).getValues();
  for (var i = vals.length - 1; i >= 0; i--) {
    if (String(vals[i][c.Client - 1]).trim().toLowerCase() !== name || vals[i][c["Send to app"] - 1] !== true) continue;
    var row = i + 2, id = String(vals[i][c.ID - 1] || "").trim(), status = String(c.Status ? vals[i][c.Status - 1] : "").trim();
    if (!id) { id = Utilities.getUuid().slice(0, 8); sheet.getRange(row, c.ID).setValue(id); }
    if (!status && c.Status) sheet.getRange(row, c.Status).setValue("Waiting for answers");
    var on = c["Answered on"] ? vals[i][c["Answered on"] - 1] : "";
    var link = c["Strategy link"] ? String(vals[i][c["Strategy link"] - 1] || "").trim() : "";
    return { id: id, done: /^answered/i.test(status), doneOn: on instanceof Date ? on.getTime() : 0,
      link: /^https:\/\/\S+$/i.test(link) ? link.slice(0, 500) : "" };
  }
  return null;
}

/** Saves a client's answers on their Nutrition row, with the numbers worked out. Returns what to email you, or null. */
function saveNutrition_(ss, client, ev) {
  var sheet = ss.getSheetByName(NUTRITION_TAB);
  if (!sheet || sheet.getLastRow() < 2) return null;
  var c = nutritionCols_(sheet);
  if (!c.ID || !c.Client) return null;
  var vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, c.width).getValues();
  var name = String(client.Name || "").trim().toLowerCase();
  for (var i = 0; i < vals.length; i++) {
    if (String(vals[i][c.ID - 1]).trim() !== String(ev.key || "") || String(vals[i][c.Client - 1]).trim().toLowerCase() !== name) continue;
    if (c.Status && /^answered/i.test(String(vals[i][c.Status - 1]))) return null; // already answered: keep the first copy
    var row = i + 2;
    var answers = (ev.answers || []).slice(0, 150).filter(function (a) { return a && a.length >= 3; }).map(function (a) {
      return [clip_(a[0], 60).trim(), clip_(a[1], 80).trim(), clip_(a[2], 3000).trim()];
    });
    // One column per question, after the fixed ones, found by heading. New questions get a new column at the end.
    var heads = c.heads.slice(), first = NUTRITION_HEADERS.length, put = {};
    answers.forEach(function (a) {
      if (!a[1] || NUTRITION_HEADERS.indexOf(a[1]) !== -1) return;
      var at = heads.indexOf(a[1]);
      if (at < 0) { heads.push(a[1]); at = heads.length - 1; }
      first = Math.min(first, at);
      put[at] = cell_(a[2]);
    });
    if (heads.length > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), heads.length - sheet.getMaxColumns());
    if (heads.length > c.width) {
      sheet.getRange(1, c.width + 1, 1, heads.length - c.width).setValues([heads.slice(c.width)]).setFontWeight("bold").setBackground("#ede9fe");
    }
    if (heads.length > first) {
      var rng = sheet.getRange(row, first + 1, 1, heads.length - first);
      var cur = rng.getValues()[0];
      for (var k = first; k < heads.length; k++) if (put[k] !== undefined) cur[k - first] = put[k];
      rng.setValues([cur]).setWrap(false);
    }
    var get = function (label) { for (var j = 0; j < answers.length; j++) if (answers[j][1] === label) return answers[j][2]; return ""; };
    var calc = nutritionCalc_(get);
    writeNutritionCalc_(sheet, nutritionCols_(sheet), row, calc);
    if (c.Status) sheet.getRange(row, c.Status).setValue("Answered");
    if (c["Answered on"]) sheet.getRange(row, c["Answered on"]).setValue(new Date());
    return { name: client.Name || "", answers: answers, calc: calc, row: row };
  }
  return null;
}

function writeNutritionCalc_(sheet, c, row, calc) {
  var set = function (col, v) { if (c[col]) sheet.getRange(row, c[col]).setValue(v === null || v === undefined ? "" : v); };
  set("Heads up", calc.headsUp);
  set("Suggested calories", calc.suggested || "");
  set("Maintenance (TDEE)", calc.tdee || "");
  set("BMR", calc.bmr || "");
  set("Protein (g)", calc.protein || "");
  set("Carbs (g)", calc.carbs || "");
  set("Fat (g)", calc.fat || "");
  set("Loss per week (kg)", calc.weekly || "");
  set("Weeks to goal", calc.weeks || "");
  if (c.Calculations) sheet.getRange(row, c.Calculations).setValue(calc.lines.join("\n")).setWrap(false);
  if (c["Heads up"]) sheet.getRange(row, c["Heads up"]).setBackground(calc.red.length ? "#fde8e8" : calc.amber.length ? "#fef3c7" : "#f3f4f6");
}

/** ScoutCo menu → Recalculate nutrition numbers: works the numbers out again for the row you're on,
 *  from what's in its answer columns now (so you can fix a weight, height or activity level). */
function recalcNutrition() {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), ui = SpreadsheetApp.getUi();
  var sheet = ss.getActiveSheet();
  if (!sheet || sheet.getName() !== NUTRITION_TAB) { ui.alert("Go to the Nutrition tab and click on the client's row first."); return; }
  var row = sheet.getActiveRange().getRow();
  if (row < 2) { ui.alert("Click on the client's row first (not the headings)."); return; }
  var c = nutritionCols_(sheet);
  var vals = sheet.getRange(row, 1, 1, c.width).getDisplayValues()[0];
  var get = function (label) { var at = c.heads.indexOf(label); return at < 0 ? "" : String(vals[at] || "").trim(); };
  if (!get("Weight (kg)") || !get("Height (cm)")) { ui.alert("That row doesn't have a weight and height yet."); return; }
  var calc = nutritionCalc_(get);
  writeNutritionCalc_(sheet, c, row, calc);
  ui.alert("Done. " + (calc.suggested ? "Suggested: " + calc.suggested + " calories a day." : ""));
}

/**
 * Works out BMR, maintenance and a suggested starting target from the answers.
 * get(label) returns an answer as text. Plain maths only, so it can be tested outside Google.
 * Formulas: Mifflin-St Jeor BMR (and Katch-McArdle if they gave a body fat %), standard activity
 * multipliers, 7,700 kcal per kg of body fat. Never suggests going below BMR (or 1,200 / 1,500).
 */
function nutritionCalc_(get) {
  var num = function (label) { var n = parseFloat(String(get(label) || "").replace(/[^0-9.\-]/g, "")); return isFinite(n) ? n : 0; };
  var has = function (label, re) { return re.test(String(get(label) || "")); };
  var round = function (x, to) { to = to || 1; return Math.round(x / to) * to; };
  var kg1 = function (x) { return Math.round(x * 10) / 10; };
  var comma = function (x) { return String(Math.round(x)).replace(/\B(?=(\d{3})+(?!\d))/g, ","); };
  var red = [], amber = [], lines = [];

  var sex = String(get("Sex") || "");
  var female = /female|woman/i.test(sex), male = !female && /male|man/i.test(sex);
  var age = num("Age"), cm = num("Height (cm)"), kg = num("Weight (kg)"), bf = num("Body fat %");
  var toLose = num("Weight to lose (kg)");
  var act = String(get("Activity level") || "");
  var factor = 0, actName = "";
  NUTRITION_ACTIVITY.forEach(function (a) { if (!factor && act.toLowerCase().indexOf(a[0].toLowerCase()) === 0) { factor = a[1]; actName = a[0]; } });
  if (!factor) { factor = 1.375; actName = "Lightly active (not answered, so assumed)"; }
  var goals = String(get("Main goals") || "");
  var wantsLoss = /lose|fat loss|weight loss/i.test(goals) || toLose > 0;
  var wantsMuscle = /muscle/i.test(goals);

  if (!(cm > 0 && kg > 0 && age > 0)) {
    return { red: [], amber: ["Missing height, weight or age, so no numbers yet."], headsUp: "Missing height, weight or age, so no numbers yet.",
      lines: ["Missing height, weight or age, so no numbers yet."] };
  }

  // Body
  var m = cm / 100, bmi = kg / (m * m);
  var healthyLow = 18.5 * m * m, healthyHigh = 24.9 * m * m;
  var goalKg = toLose > 0 ? kg - toLose : 0;

  // Things to be careful with. Red: hold off on a deficit and talk first. Amber: go gently.
  var food = String(get("Sounds like me") || "");
  if (/eat a large amount/i.test(food)) red.push("Ticked eating a large amount in a short time and feeling they can't stop (possible binge eating)");
  if (/make up for eating/i.test(food)) red.push("Ticked making up for eating (vomiting, laxatives or exercising it off)");
  if (/cut right back|avoid eating/i.test(food)) red.push("Ticked avoiding eating or cutting right back to control their weight");
  if (/^yes/i.test(String(get("Eating disorder history") || ""))) red.push("Eating disorder history: " + get("Eating disorder history"));
  if (/in person/i.test(String(get("Eating disorder history") || ""))) amber.push("Would rather talk in person about any eating disorder history");
  if (/^pregnant|breastfeeding/i.test(String(get("Pregnant or breastfeeding") || ""))) red.push("Pregnant or breastfeeding: " + get("Pregnant or breastfeeding") + ". No deficit; GP or dietitian guidance first");
  if (age < 18) red.push("Under 18 (age " + age + "). No deficit: fuel growth and training, and involve a parent");
  if (bmi < 18.5) red.push("BMI " + bmi.toFixed(1) + " is under 18.5 (underweight range)");
  if (goalKg && goalKg / (m * m) < 18.5) red.push("Goal weight " + kg1(goalKg) + " kg would be under a BMI of 18.5 (below " + kg1(healthyLow) + " kg for their height)");

  if (/stressed|sad|bored/i.test(food)) amber.push("Emotional or comfort eating");
  if (/guilty|anxious/i.test(food)) amber.push("Guilt or anxiety after eating");
  if (/strict rules|good and bad/i.test(food)) amber.push("Strict food rules or good and bad foods");
  if (/weight or shape/i.test(food)) amber.push("Weight or shape has a big effect on how they feel about themselves");
  if (/lost a lot of weight/i.test(food)) amber.push("Lost a lot of weight quickly in the past year");
  if (/skip meals/i.test(food)) amber.push("Often skips meals");
  if (/struggle|up and down/i.test(String(get("Relationship with food") || ""))) amber.push("Describes their relationship with food as " + String(get("Relationship with food")).toLowerCase());
  if (/not good for me/i.test(String(get("Tracking food") || ""))) amber.push("Says tracking food isn't good for them, so avoid calorie counting");
  if (/diabetes/i.test(String(get("Health conditions") || ""))) amber.push("Diabetes or pre-diabetes: check any changes with their GP, especially if they're on medication");
  if (/ozempic|wegovy|mounjaro|saxenda|semaglutide|tirzepatide|glp/i.test(String(get("Medications and supplements") || ""))) amber.push("Taking a weight loss medication (GLP-1): work with their GP");
  var conditions = String(get("Health conditions") || "").replace(/(^|,\s*)None(,|$)/i, "").trim();
  if (conditions && !/diabetes/i.test(conditions)) amber.push("Health conditions: " + conditions);

  // Energy
  var sexConst = female ? -161 : male ? 5 : -78;
  var bmr = 10 * kg + 6.25 * cm - 5 * age + sexConst;
  var katch = bf > 3 && bf < 60 ? 370 + 21.6 * kg * (1 - bf / 100) : 0;
  var tdee = bmr * factor;
  var floor = Math.max(bmr, female ? 1200 : male ? 1500 : 1350);

  lines.push("Age " + age + ", " + (female ? "female" : male ? "male" : "sex not given (used the average of the male and female formulas)") +
    ", " + cm + " cm, " + kg1(kg) + " kg" + (bf ? ", " + bf + "% body fat" : ""));
  lines.push("BMI " + bmi.toFixed(1) + ". Healthy weight range for their height: " + kg1(healthyLow) + " to " + kg1(healthyHigh) + " kg");
  lines.push("BMR (Mifflin-St Jeor): " + comma(bmr) + " kcal" + (katch ? ". Katch-McArdle (from body fat %): " + comma(katch) + " kcal" : ""));
  lines.push("Activity: " + actName + " (x" + factor + "). Maintenance (TDEE): " + comma(tdee) + " kcal a day");
  lines.push("Maintenance at each activity level: " + NUTRITION_ACTIVITY.map(function (a) { return a[0] + " " + comma(round(bmr * a[1], 10)); }).join(", "));

  // Suggested starting target
  var suggested, pct = 0, label, weekly = 0, weeks = 0;
  var pace = String(get("Pace") || "");
  if (red.length) {
    suggested = tdee; label = "maintenance only: hold off on a deficit until you've talked it through, see the heads up";
  } else if (wantsLoss) {
    pct = /slow/i.test(pace) ? 0.10 : /fast/i.test(pace) ? 0.25 : 0.20;
    if (amber.length && pct > 0.15) pct = 0.15;
    if (bmi < 23 && pct > 0.15) pct = 0.15; // leaner people: smaller deficit
    suggested = tdee * (1 - pct);
    label = Math.round(pct * 100) + "% deficit" + (amber.length ? ", kept gentle because of the heads up" : "");
    if (suggested < floor) { suggested = floor; label += ". Raised to " + comma(floor) + " so it isn't below their BMR"; }
  } else if (wantsMuscle) {
    suggested = tdee * 1.075; label = "Small surplus (+7.5%) for building muscle";
  } else {
    suggested = tdee; label = "Maintenance";
  }
  suggested = round(suggested, 10);
  var deficit = tdee - suggested;
  if (wantsLoss && !red.length && deficit > 0) {
    weekly = deficit * 7 / 7700;
    lines.push("Suggested starting target: " + comma(suggested) + " kcal a day (" + label + "). That's about " + comma(deficit) + " kcal a day under maintenance, " +
      "roughly " + kg1(weekly) + " kg a week (" + (weekly / kg * 100).toFixed(1) + "% of bodyweight)");
    if (toLose > 0) {
      weeks = Math.ceil(toLose / weekly);
      lines.push("To lose " + kg1(toLose) + " kg (goal " + kg1(goalKg) + " kg): about " + weeks + " weeks at this rate, plus breaks. Real progress is rarely a straight line");
    }
  } else {
    lines.push("Suggested starting target: " + comma(suggested) + " kcal a day (" + label + ")");
  }

  // Their date, if they gave one
  var by = String(get("Reach it by") || "");
  var dm = by.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (toLose > 0 && dm && !red.length) {
    var days = (new Date(+dm[3], +dm[2] - 1, +dm[1]) - new Date()) / 86400000;
    if (days > 0) {
      var need = toLose * 7700 / days, needWeekly = toLose / (days / 7);
      var tooFast = need > tdee * 0.25 || needWeekly > kg * 0.01;
      lines.push("To reach it by " + by + " they'd need about " + comma(need) + " kcal a day under maintenance (" + kg1(needWeekly) + " kg a week). " +
        (tooFast ? "That's faster than is sustainable, so worth resetting expectations" : "That's realistic"));
      if (tooFast && !red.length) amber.push("Their date (" + by + ") would need more than a safe rate of loss");
    }
  }

  // Macros for the suggested target
  var refKg = bmi >= 30 ? 25 * m * m : kg; // protein from a healthy reference weight if BMI is 30+
  var protein = round(refKg * (wantsLoss || wantsMuscle ? 1.8 : 1.6), 5);
  var fat = round(Math.max(suggested * 0.28 / 9, kg * 0.6), 5);
  var carbs = round(Math.max((suggested - protein * 4 - fat * 9) / 4, 0), 5);
  lines.push("Macros: protein " + protein + " g (" + (wantsLoss || wantsMuscle ? "1.8" : "1.6") + " g per kg" + (bmi >= 30 ? " of a reference weight of " + kg1(refKg) + " kg" : "") + ", range 1.6 to 2.2), " +
    "fat " + fat + " g (about 28%), carbs " + carbs + " g (the rest)");
  lines.push("Fibre " + (female ? 25 : 30) + " g a day. Water about " + kg1(kg * 0.035) + " L a day, plus extra on training days");
  lines.push("These are starting estimates. Check the trend over 2 to 3 weeks and adjust");

  var headsUp = red.length ? "HOLD OFF ON A DEFICIT: " + red.join("; ") + (amber.length ? ". Also: " + amber.join("; ") : "")
    : amber.join("; ");
  return {
    red: red, amber: amber, headsUp: headsUp, lines: lines,
    bmr: Math.round(bmr), tdee: Math.round(tdee), suggested: suggested, protein: protein, carbs: carbs, fat: fat,
    weekly: weekly ? kg1(weekly) : "", weeks: weeks || "", bmi: Math.round(bmi * 10) / 10
  };
}

/** Saves a PDF of each questionnaire in your Drive, links it on the row, and emails you everything. */
function notifyNutrition_(ss, list) {
  list.forEach(function (s) {
    var pdf = null;
    try { pdf = nutritionPdf_(ss, s); } catch (err) { /* the answers are already on the row */ }
    try {
      var to = Session.getEffectiveUser().getEmail();
      if (!to) return;
      var sheet = ss.getSheetByName(NUTRITION_TAB);
      var link = ss.getUrl() + (sheet ? "#gid=" + sheet.getSheetId() : "");
      var html = nutritionHtml_(s, "email") + '<p style="margin-top:20px"><a href="' + link + '">Open the Nutrition tab</a></p>';
      var text = nutritionText_(s) + "\n\nIt's all on the Nutrition tab:\n" + link;
      var mail = { to: to, subject: "ScoutCo: " + s.name + "'s nutrition questionnaire" + (s.calc.red.length ? " (heads up)" : ""),
        body: text, htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px;color:#1a1a1a">' + html + "</div>" };
      if (pdf) mail.attachments = [pdf.getBlob()];
      MailApp.sendEmail(mail);
    } catch (err) { /* email is a bonus; the answers are already saved */ }
  });
}

/** The heads up, the numbers and every answer, as HTML (for the email and the PDF). */
function nutritionHtml_(s, kind) {
  var calc = s.calc, out = [];
  if (calc.red.length) {
    out.push('<div style="background:#fde8e8;color:#8a1c1c;padding:10px 12px;border-radius:8px;margin:0 0 10px"><b>Hold off on a calorie deficit for now.</b> ' +
      "Have a gentle chat first, and think about referring them to their GP or a dietitian. If it's about eating, the Butterfly Foundation helpline is 1800 33 4673." +
      "<ul style=\"margin:6px 0 0;padding-left:18px\">" + calc.red.map(function (r) { return "<li>" + esc_(r) + "</li>"; }).join("") + "</ul></div>");
  }
  if (calc.amber.length) {
    out.push('<div style="background:#fef3c7;color:#78350f;padding:10px 12px;border-radius:8px;margin:0 0 10px"><b>Go gently:</b>' +
      "<ul style=\"margin:6px 0 0;padding-left:18px\">" + calc.amber.map(function (r) { return "<li>" + esc_(r) + "</li>"; }).join("") + "</ul></div>");
  }
  if (calc.suggested) {
    var tile = function (k, v) { return '<td style="padding:8px 10px;background:#f3f0fa;border-radius:6px;text-align:center"><div style="font-size:' + (kind === "pdf" ? 16 : 20) + 'px;font-weight:bold">' + esc_(v) + '</div><div style="font-size:11px;color:#5f5f5f">' + esc_(k) + "</div></td>"; };
    out.push('<table style="border-collapse:separate;border-spacing:6px;margin:4px -6px 6px"><tr>' +
      tile("Suggested kcal a day", String(calc.suggested).replace(/\B(?=(\d{3})+(?!\d))/g, ",")) + tile("Maintenance", String(calc.tdee).replace(/\B(?=(\d{3})+(?!\d))/g, ",")) +
      tile("Protein", calc.protein + " g") + tile("Carbs", calc.carbs + " g") + tile("Fat", calc.fat + " g") + "</tr></table>");
  }
  out.push('<h3 style="margin:14px 0 6px;color:#7D4FB3;font-size:14px;text-transform:uppercase">The numbers</h3>' +
    "<ul style=\"margin:0;padding-left:18px\">" + calc.lines.map(function (l) { return "<li style=\"margin:3px 0\">" + esc_(l) + "</li>"; }).join("") + "</ul>");
  var section = "";
  s.answers.forEach(function (a) {
    if (!a[2]) return;
    if (a[0] !== section) {
      section = a[0];
      out.push('<h3 style="margin:16px 0 4px;color:#7D4FB3;font-size:14px;text-transform:uppercase">' + esc_(section) + "</h3>");
    }
    out.push('<p style="margin:3px 0"><b>' + esc_(a[1]) + ":</b> " + esc_(a[2]).replace(/\n/g, "<br>") + "</p>");
  });
  return out.join("");
}

function nutritionText_(s) {
  var calc = s.calc, out = [];
  if (calc.red.length) out.push("HOLD OFF ON A CALORIE DEFICIT FOR NOW. Have a gentle chat first, and think about referring them to their GP or a dietitian. Butterfly Foundation helpline: 1800 33 4673.\n- " + calc.red.join("\n- "));
  if (calc.amber.length) out.push("GO GENTLY:\n- " + calc.amber.join("\n- "));
  out.push("THE NUMBERS\n- " + calc.lines.join("\n- "));
  var section = "";
  s.answers.forEach(function (a) {
    if (!a[2]) return;
    var line = a[1] + ": " + a[2];
    if (a[0] !== section) { section = a[0]; out.push(section.toUpperCase() + "\n" + line); }
    else out[out.length - 1] += "\n" + line;
  });
  return out.join("\n\n");
}

/** Makes "Nutrition - <name> - <date>.pdf" in the ScoutCo nutrition folder and links it on their row. */
function nutritionPdf_(ss, s) {
  var tz = ss.getSpreadsheetTimeZone(), now = new Date();
  var html = '<html><body style="font-family:Arial,sans-serif;font-size:11px;color:#111;line-height:1.4">' +
    '<h1 style="font-size:20px;margin:0 0 4px">' + esc_(s.name) + "</h1>" +
    '<p style="color:#5f5f5f;margin:0 0 10px">Nutrition questionnaire, answered in the ScoutCo app on ' + esc_(Utilities.formatDate(now, tz, "d MMMM yyyy, h:mm a")) + "</p>" +
    nutritionHtml_(s, "pdf") + "</body></html>";
  var fileName = "Nutrition - " + String(s.name).replace(/[\\\/:*?"<>|]/g, "") + " - " + Utilities.formatDate(now, tz, "yyyy-MM-dd") + ".pdf";
  var file = nutritionFolder_().createFile(Utilities.newBlob(html, "text/html", "nutrition.html").getAs("application/pdf").setName(fileName));
  var sheet = ss.getSheetByName(NUTRITION_TAB);
  if (sheet && s.row) {
    var c = nutritionCols_(sheet);
    if (c.PDF) sheet.getRange(s.row, c.PDF).setFormula('=HYPERLINK("' + file.getUrl() + '","Open PDF")');
  }
  return file;
}

/** The "ScoutCo nutrition" folder in your Drive (made the first time). Only you can open it. */
function nutritionFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty("nutritionFolder");
  if (id) {
    try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (err) { /* deleted: make a new one */ }
  }
  var found = DriveApp.getFoldersByName(NUTRITION_FOLDER);
  var folder = found.hasNext() ? found.next() : DriveApp.createFolder(NUTRITION_FOLDER);
  props.setProperty("nutritionFolder", folder.getId());
  return folder;
}

/* ------------------------------------------------------------------ */
/* Professional development (PD) log: Kirst's own CPD record for        */
/* reaccreditation. Coach only. Lives on the "PD log" tab.              */
/* ------------------------------------------------------------------ */

var PD_TAB = "PD log";
var PD_HEADERS = ["Status", "Date", "Activity", "Provider", "Type", "Hours", "CPD points", "Certificate", "Course link", "Notes", "ID"];
var PD_STATUSES = ["Done", "Planned"];
var PD_TYPES = ["Course", "Workshop", "Conference", "Webinar", "Online module", "First aid / CPR", "Mentoring", "Reading / research", "Other"];
var PD_FOLDER = "ScoutCo PD certificates";
var PD_FILE_MAX = 10 * 1024 * 1024; // biggest certificate the app accepts
var PD_POINTS_SETTING = "PD points needed";
var PD_START_SETTING = "PD period start";
var PD_END_SETTING = "PD period end";
// Kirst's first wishlist course (added when the tab is first made).
var PD_FIRST_WISH = ["Planned", "", "Assessing Strength and Power", "La Trobe University", "Course", "", "", "",
  "https://shortcourses.latrobe.edu.au/assessing-strength-and-power", ""];

/** The PD log tab, made the first time it's needed. */
function pdTab_(ss) {
  var sheet = ss.getSheetByName(PD_TAB);
  if (sheet) return sheet;
  sheet = ss.insertSheet(PD_TAB);
  sheet.appendRow(PD_HEADERS);
  styleHeader_(sheet, PD_HEADERS.length);
  sheet.getRange("A2:A").setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(PD_STATUSES, true).setAllowInvalid(false).build());
  sheet.getRange("B2:B").setNumberFormat("dd/mm/yyyy");
  sheet.getRange("E2:E").setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(PD_TYPES, true).setAllowInvalid(true).build());
  sheet.setColumnWidth(3, 300);
  sheet.setColumnWidth(4, 180);
  sheet.setColumnWidth(8, 200);
  sheet.setColumnWidth(9, 200);
  sheet.setColumnWidth(10, 300);
  sheet.appendRow(PD_FIRST_WISH.concat([newPdId_()]));
  return sheet;
}

function newPdId_() { return "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

/** Where each PD log column is (0-based), found by its heading. Missing headings are added on the right. */
function pdCols_(sheet) {
  var width = Math.max(sheet.getLastColumn(), 1);
  var h = sheet.getRange(1, 1, 1, width).getDisplayValues()[0].map(function (x) { return String(x).trim().toLowerCase(); });
  var cols = {};
  [["status", "Status"], ["date", "Date"], ["name", "Activity"], ["provider", "Provider"], ["kind", "Type"], ["hours", "Hours"],
    ["points", "CPD points"], ["cert", "Certificate"], ["link", "Course link"], ["notes", "Notes"], ["id", "ID"]].forEach(function (c) {
    var at = h.indexOf(c[1].toLowerCase());
    if (at < 0) {
      at = h.length;
      h.push(c[1].toLowerCase());
      sheet.getRange(1, at + 1).setValue(c[1]).setFontWeight("bold").setBackground("#ede9fe");
    }
    cols[c[0]] = at;
  });
  cols.width = h.length;
  return cols;
}

function pdNum_(v) {
  var n = parseFloat(String(v == null ? "" : v).replace(",", "."));
  return isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : "";
}
function pdDay_(v, tz) {
  var d = toDate_(v);
  return d ? Utilities.formatDate(d, tz, "yyyy-MM-dd") : "";
}
function pdIsPlanned_(v) { return /^(planned|plan|wishlist|wish|to do|todo)$/i.test(text_(v)); }

/** Everything on the PD log tab, plus the reaccreditation target from the Settings tab. */
function pdFor_(ss) {
  var tz = ss.getSpreadsheetTimeZone();
  var target = { points: pdNum_(setting_(ss, PD_POINTS_SETTING)), start: pdDay_(setting_(ss, PD_START_SETTING), tz), end: pdDay_(setting_(ss, PD_END_SETTING), tz) };
  var sheet = ss.getSheetByName(PD_TAB);
  if (!sheet || sheet.getLastRow() < 2) return { items: [], target: target };
  var lock = LockService.getScriptLock();
  var locked = lock.tryLock(10000);
  try {
    var c = pdCols_(sheet);
    var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, c.width).getValues();
    var items = [];
    values.forEach(function (r, i) {
      var name = text_(r[c.name]);
      if (!name) return;
      var id = text_(r[c.id]);
      if (!id) {
        if (!locked) return; // gets an ID next time
        id = newPdId_();
        sheet.getRange(i + 2, c.id + 1).setValue(id);
      }
      items.push({ id: id, status: pdIsPlanned_(r[c.status]) ? "Planned" : "Done", date: pdDay_(r[c.date], tz), name: name,
        provider: text_(r[c.provider]), kind: text_(r[c.kind]), hours: pdNum_(r[c.hours]), points: pdNum_(r[c.points]),
        cert: text_(r[c.cert]), link: text_(r[c.link]), notes: text_(r[c.notes]) });
    });
    if (locked) SpreadsheetApp.flush();
    return { items: items, target: target };
  } finally {
    if (locked) lock.releaseLock();
  }
}

/** Only web links go in the Certificate and Course link columns. */
function pdUrl_(v) { v = clip_(v, 500).trim(); return /^https?:\/\/\S+$/i.test(v) ? v : ""; }

/** Saves one change from the app: a new activity or wishlist course, an edit, or a delete. */
function savePd_(pd, ev) {
  var id = String(ev.key || "");
  if (!/^[a-z0-9]{4,40}$/i.test(id)) return;
  var sheet = pd.sheet, c = pd.cols;
  var at = pd.ids.indexOf(id); // index into the sheet's rows (0 = row 1)
  if (ev.del) {
    if (at > 0) {
      if (sheet.getMaxRows() > 2) sheet.deleteRow(at + 1); else sheet.getRange(at + 1, 1, 1, c.width).clearContent();
      pd.ids.splice(at, 1);
    }
    return;
  }
  var name = clip_(ev.name, 300).trim();
  if (!name) return;
  var tz = pd.tz;
  var date = /^\d{4}-\d{2}-\d{2}$/.test(String(ev.date || "")) ? Utilities.parseDate(ev.date, tz, "yyyy-MM-dd") : "";
  var row;
  if (at > 0) row = sheet.getRange(at + 1, 1, 1, c.width).getValues()[0];
  else { row = []; for (var i = 0; i < c.width; i++) row.push(""); }
  row[c.status] = ev.status === "Planned" ? "Planned" : "Done";
  row[c.date] = date;
  row[c.name] = cell_(name);
  row[c.provider] = cell_(clip_(ev.provider, 200).trim());
  row[c.kind] = cell_(clip_(ev.kind, 60).trim());
  row[c.hours] = pdNum_(ev.hours);
  row[c.points] = pdNum_(ev.points);
  row[c.cert] = pdUrl_(ev.cert);
  row[c.link] = pdUrl_(ev.link);
  row[c.notes] = cell_(clip_(ev.notes, 2000).trim());
  row[c.id] = id;
  if (at > 0) {
    sheet.getRange(at + 1, 1, 1, c.width).setValues([row]);
  } else {
    sheet.appendRow(row);
    pd.ids.push(id);
  }
}

/** Saves the reaccreditation target (points needed, period start and end) on the Settings tab. */
function savePdTarget_(ss, ev) {
  var sheet = setupSettingsTab_(ss);
  var tz = ss.getSpreadsheetTimeZone();
  var day = function (v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? Utilities.parseDate(v, tz, "yyyy-MM-dd") : ""; };
  var want = [[PD_POINTS_SETTING, pdNum_(ev.points)], [PD_START_SETTING, day(ev.start)], [PD_END_SETTING, day(ev.end)]];
  var names = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), 1).getDisplayValues().map(function (r) { return String(r[0]).trim().toLowerCase(); });
  want.forEach(function (w) {
    var at = names.indexOf(w[0].toLowerCase());
    if (at < 0) { sheet.appendRow([w[0], ""]); names.push(w[0].toLowerCase()); at = names.length - 1; }
    var cell = sheet.getRange(at + 1, 2);
    cell.setValue(w[1]);
    if (w[1] instanceof Date) cell.setNumberFormat("dd/mm/yyyy");
  });
}

function pdFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty("pdFolder");
  if (id) {
    try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (err) { /* deleted: make a new one */ }
  }
  var found = DriveApp.getFoldersByName(PD_FOLDER);
  var folder = found.hasNext() ? found.next() : DriveApp.createFolder(PD_FOLDER);
  props.setProperty("pdFolder", folder.getId());
  return folder;
}

/** Saves a certificate (photo or PDF) to the "ScoutCo PD certificates" folder in Kirst's Drive. Private: only she can open it. */
function savePdFile_(ss, client, v) {
  if (!isCoach_(client.Type)) return { error: "Only Kirst can do that." };
  var mime = /^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/.test(String(v.mime || "")) ? String(v.mime) : "";
  if (!mime) return { error: "Certificates need to be a photo or a PDF." };
  var bytes = Utilities.base64Decode(String(v.data || ""));
  if (!bytes.length) return { error: "That file looks empty." };
  if (bytes.length > PD_FILE_MAX) return { error: "That file is too big. Keep it under 10 MB." };
  var stamp = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), "yyyy-MM-dd");
  var base = clip_(String(v.title || "Certificate").replace(/[\\\/:*?"<>|]+/g, " "), 120).trim() || "Certificate";
  var ext = mime === "application/pdf" ? "pdf" : mime.split("/")[1].replace("jpeg", "jpg");
  var file = pdFolder_().createFile(Utilities.newBlob(bytes, mime, stamp + " - " + base + "." + ext));
  return { ok: true, url: file.getUrl() };
}

/** ScoutCo menu → Set up PD log. */
function setupPd() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  setupSettingsTab_(ss);
  ss.setActiveSheet(pdTab_(ss));
  SpreadsheetApp.getUi().alert("Done! Your PD log is ready.\n\n" +
    "Log courses, workshops and webinars from the PD log tab in your coach app, or type them straight in here (one per row). " +
    "Status \"Done\" counts towards your totals. \"Planned\" is your wishlist.\n\n" +
    "Certificates you add in the app go in a Drive folder called \"" + PD_FOLDER + "\".");
}
