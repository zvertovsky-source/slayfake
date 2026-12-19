(() => {
  const C = window.CONFIG;
  const $ = (id) => document.getElementById(id);
  const sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY);

  const state = { session: null, noms: [], myVotes: {}, settings: {}, current: null, chosen: null, authMode: "login" };

  // ---------- helpers ----------
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    Object.entries(props).forEach(([k, v]) => (k === "class" ? (n.className = v) : n.setAttribute(k, v)));
    kids.forEach((k) => n.append(k));
    return n;
  };
  const say = (node, text, type = "") => { node.textContent = text; node.className = "msg " + type; };
  const safeUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };
  const votingOpen = () => {
    const end = state.settings.voting_ends_at;
    return !end || Date.now() < new Date(end).getTime();
  };

  // ---------- countdown ----------
  $("eventText").textContent = $("eventText2").textContent = C.EVENT_TEXT;
  document.querySelector(".logo").textContent = C.SITE_NAME;
  const tick = () => {
    const ms = Math.max(0, new Date(C.EVENT_DATE) - Date.now());
    const d = Math.floor(ms / 864e5), h = Math.floor(ms / 36e5) % 24, m = Math.floor(ms / 6e4) % 60;
    $("cdD").textContent = String(d).padStart(2, "0");
    $("cdH").textContent = String(h).padStart(2, "0");
    $("cdM").textContent = String(m).padStart(2, "0");
  };
  tick(); setInterval(tick, 30000);

  // ---------- data ----------
  async function loadSettings() {
    const { data } = await sb.from("settings").select("key,value");
    state.settings = Object.fromEntries((data || []).map((r) => [r.key, r.value]));
    const end = state.settings.voting_ends_at;
    $("deadline").textContent = !end ? "" : votingOpen()
      ? "Голосование до " + new Date(end).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })
      : "Голосование завершено";
  }

  async function loadNominations() {
    const { data, error } = await sb.from("nominations")
      .select("id,title,description,nominees(id,name,link)").eq("active", true).order("sort");
    if (error) { $("nomGrid").replaceChildren(el("p", { class: "muted" }, "Не удалось загрузить номинации. Обнови страницу.")); return; }
    state.noms = data || [];
  }

  async function loadMyVotes() {
    state.myVotes = {};
    if (!state.session) return;
    const { data } = await sb.from("votes").select("nomination_id,nominee_id");
    (data || []).forEach((v) => (state.myVotes[v.nomination_id] = v.nominee_id));
  }

  // ---------- render ----------
  function renderNominations() {
    const grid = $("nomGrid");
    grid.replaceChildren();
    if (!state.noms.length) { grid.append(el("p", { class: "muted" }, "Номинации скоро появятся.")); return; }
    const open = votingOpen();
    state.noms.forEach((n) => {
      const votedFor = state.myVotes[n.id];
      const who = votedFor && n.nominees.find((x) => x.id === votedFor);
      const card = el("button", { class: "card" + (votedFor ? " voted" : "") + (!open ? " closed" : ""), type: "button" },
        el("h3", {}, n.title),
        el("p", {}, n.description || ""),
        el("span", { class: "tag" }, votedFor ? "Твой голос: " + (who ? who.name : "принят") : open ? "Выбрать" : "Голосование завершено"));
      card.addEventListener("click", () => openVote(n));
      grid.append(card);
    });
    $("nomHint").textContent = open ? "Нажми на номинацию, чтобы выбрать победителя." : "Голосование завершено.";
  }

  async function renderWinners() {
    if (state.settings.results_published !== "true") { $("winners").hidden = true; return; }
    const { data } = await sb.rpc("get_results");
    if (!data || !data.length) return;
    const grid = $("winGrid"); grid.replaceChildren();
    state.noms.forEach((n) => {
      const rows = data.filter((r) => r.nomination_id === n.id).sort((a, b) => b.votes - a.votes);
      if (!rows.length) return;
      const top = n.nominees.find((x) => x.id === rows[0].nominee_id);
      const card = el("div", { class: "card win closed" },
        el("p", {}, n.title),
        el("span", { class: "name" }, top ? top.name : "—"),
        el("span", { class: "tag" }, rows[0].votes + " гол."));
      grid.append(card);
    });
    $("winners").hidden = false;
  }

  // ---------- voting flow ----------
  function step(n) { [1, 2, 3].forEach((i) => ($("voteStep" + i).hidden = i !== n)); }

  function openVote(nom) {
    if (!state.session) { openAuth("login"); return; }
    if (!votingOpen()) return;
    state.current = nom; state.chosen = null;
    say($("voteMsg"), "");
    if (state.myVotes[nom.id]) {
      const who = nom.nominees.find((x) => x.id === state.myVotes[nom.id]);
      $("voteTitle").textContent = nom.title;
      $("voteDesc").textContent = "Ты уже проголосовал: " + (who ? who.name : "голос принят") + ". Изменить голос нельзя.";
      $("nomineeList").replaceChildren(); step(1); $("voteDlg").showModal(); return;
    }
    $("voteTitle").textContent = nom.title;
    $("voteDesc").textContent = nom.description || "Выбери одного участника.";
    const list = $("nomineeList"); list.replaceChildren();
    nom.nominees.forEach((p) => {
      const b = el("button", { type: "button" }, el("span", {}, p.name));
      const url = p.link && safeUrl(p.link);
      if (url) {
        const a = el("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, "Профиль");
        a.addEventListener("click", (e) => e.stopPropagation());
        b.append(a);
      }
      b.addEventListener("click", () => { state.chosen = p; $("chosenName").textContent = p.name; step(2); });
      list.append(el("li", {}, b));
    });
    if (!nom.nominees.length) list.append(el("li", { class: "muted" }, "Участников пока нет."));
    step(1); $("voteDlg").showModal();
  }

  $("backBtn").onclick = () => step(1);
  $("doneBtn").onclick = () => { $("voteDlg").close(); location.hash = "#nominations"; };
  $("confirmBtn").onclick = async () => {
    const btn = $("confirmBtn"); btn.disabled = true;
    const { error } = await sb.from("votes").insert({ nomination_id: state.current.id, nominee_id: state.chosen.id });
    btn.disabled = false;
    if (error) {
      const msg = error.code === "23505" ? "Ты уже голосовал в этой номинации." : error.message || "Не удалось отправить голос.";
      say($("voteMsg"), msg, "err");
      if (error.code === "23505") { await loadMyVotes(); renderNominations(); }
      return;
    }
    state.myVotes[state.current.id] = state.chosen.id;
    renderNominations(); step(3);
  };

  // ---------- auth ----------
  const AUTH = {
    login:  { title: "Вход в аккаунт", btn: "Войти", pass: true, sw: "Нет аккаунта? Регистрация", sw2: "Забыли пароль?" },
    reg:    { title: "Регистрация", btn: "Создать аккаунт", pass: true, sw: "Уже есть аккаунт? Войти", sw2: "" },
    reset:  { title: "Новый пароль", btn: "Отправить ссылку", pass: false, sw: "Вспомнил пароль? Войти", sw2: "" },
  };
  function openAuth(mode) {
    state.authMode = mode; const m = AUTH[mode];
    $("authTitle").textContent = m.title; $("authSubmit").textContent = m.btn;
    $("passRow").hidden = !m.pass;
    $("password").autocomplete = mode === "reg" ? "new-password" : "current-password";
    $("toReg").textContent = m.sw; $("toReset").textContent = m.sw2; $("toReset").hidden = !m.sw2;
    say($("authMsg"), "");
    if (!$("authDlg").open) $("authDlg").showModal();
  }
  $("authBtn").onclick = async () => { state.session ? await sb.auth.signOut() : openAuth("login"); };
  $("toReg").onclick = (e) => { e.preventDefault(); openAuth(state.authMode === "login" ? "reg" : "login"); };
  $("toReset").onclick = (e) => { e.preventDefault(); openAuth("reset"); };

  $("authSubmit").onclick = async () => {
    const email = $("email").value.trim(), password = $("password").value, mode = state.authMode;
    if (!email) return say($("authMsg"), "Введи почту.", "err");
    if (mode !== "reset" && (mode === "reg" ? password.length < 10 : !password))
      return say($("authMsg"), mode === "reg" ? "Пароль — от 10 символов." : "Введи пароль.", "err");
    const redirect = location.origin + location.pathname;
    let error;
    if (mode === "login") ({ error } = await sb.auth.signInWithPassword({ email, password }));
    if (mode === "reg") {
      let data; ({ data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: redirect } }));
      if (!error) return say($("authMsg"), data.session ? "Готово, ты в аккаунте." : "Мы отправили письмо. Подтверди почту и вернись сюда.", "ok");
    }
    if (mode === "reset") {
      ({ error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirect }));
      if (!error) return say($("authMsg"), "Если такая почта есть, мы отправили ссылку для сброса пароля.", "ok");
    }
    if (error) return say($("authMsg"), /Invalid login/i.test(error.message) ? "Неверная почта или пароль." : error.message, "err");
    $("authDlg").close();
  };

  $("newPassBtn").onclick = async () => {
    const p = $("newPass").value;
    if (p.length < 10) return say($("newPassMsg"), "Пароль — от 10 символов.", "err");
    const { error } = await sb.auth.updateUser({ password: p });
    if (error) return say($("newPassMsg"), error.message, "err");
    $("newPassDlg").close();
  };

  async function onSession(session) {
    state.session = session;
    $("authBtn").textContent = session ? "Выйти" : "Войти";
    await loadMyVotes(); renderNominations();
  }
  sb.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") { setTimeout(() => $("newPassDlg").showModal(), 0); }
    setTimeout(() => onSession(session), 0); // не вызываем запросы внутри колбэка синхронно
  });

  // ---------- start ----------
  (async () => {
    const { data } = await sb.auth.getSession();
    state.session = data.session;
    $("authBtn").textContent = state.session ? "Выйти" : "Войти";
    await loadSettings();
    await loadNominations();
    await loadMyVotes();
    renderNominations();
    renderWinners();
  })();
})();
