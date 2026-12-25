// Supabase接続設定：Project URLとPublishable keyを設定してください。
const SUPABASE_URL = "https://zubsfzbuqwntuhdyhsjj.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_GyxukQ8e2mIpPw0XjV1Omg_j-ZOxNr_";

const $ = (id) => document.getElementById(id);
const state = {
  role: "manager", start: new Date(), end: new Date(Date.now() + 30 * 86400000),
  permit: false, active: false, view: new Date(), history: [], sessions: [], sessionId: null, showAllHistory: false
};
let supabaseClient = null;
let currentProfile = null;
let realtimeChannel = null;
let refreshInProgress = false;
let pendingReleasePin = null;

const pad = (n) => String(n).padStart(2, "0");
const fmtDate = (d) => `${d.getFullYear()}.${pad(d.getMonth()+1)}.${pad(d.getDate())}`;
const toLocalInput = (d) => new Date(d.getTime() - d.getTimezoneOffset()*60000).toISOString().slice(0,16);
function toast(message) {
  $("toast").textContent = message;
  $("toast").classList.add("show");
  setTimeout(() => $("toast").classList.remove("show"), 2300);
}
function update() {
  const now = new Date();
  const elapsed = state.active ? Math.max(0, now - state.start) : 0;
  const remaining = state.active ? Math.max(0, state.end - now) : 0;
  const elapsedDays = Math.floor(elapsed / 86400000);
  const total = Math.max(1, state.end - state.start);
  const pct = state.active ? Math.min(100, Math.max(0, elapsed / total * 100)) : 0;
  $("elapsedDays").textContent = state.active ? elapsedDays : "—";
  $("progressBar").style.width = pct + "%";
  $("progressText").textContent = state.active ? Math.floor(pct) + "% COMPLETE" : "NO ACTIVE PERIOD";
  $("startDate").textContent = state.active ? fmtDate(state.start) : "—";
  $("startTime").textContent = state.active ? pad(state.start.getHours()) + ":" + pad(state.start.getMinutes()) : "";
  $("endDate").textContent = state.active ? fmtDate(state.end) : "—";
  $("endTime").textContent = state.active ? pad(state.end.getHours()) + ":" + pad(state.end.getMinutes()) : "";
  const mins = Math.floor(remaining / 60000);
  const days = Math.floor(mins / 1440), hours = Math.floor(mins % 1440 / 60), minutes = mins % 60;
  $("remainDays").textContent = days;
  $("remainHours").textContent = pad(hours);
  $("remainMinutes").textContent = pad(minutes);
  $("remainingLabel").textContent = !state.active ? "NO ACTIVE PERIOD" : remaining <= 0 ? "PERIOD COMPLETED" : `${days} DAYS LEFT`;
  $("statusText").textContent = state.active ? "ACTIVE SESSION" : "WAITING FOR NEXT SESSION";
  const canRelease = state.active && (Date.now() >= state.end.getTime() || state.permit);
  $("releaseBtn").disabled = state.role !== "member" || !canRelease;
  $("releaseHelp").textContent = canRelease ? "解除可能です。確認して解除してください。" : "期間満了または管理者の許可で有効になります";
  $("permitBtn").innerHTML = state.permit
    ? '<span>◇</span><b>解除許可を取り消す</b><small>被管理者の解除ボタンを無効化</small>'
    : '<span>◇</span><b>解除許可を出す</b><small>被管理者の解除ボタンを有効化</small>';
  $("newSessionBtn").disabled = state.role !== "manager";
  $("shortenBtn").disabled = state.role !== "manager";
  renderCalendar();
  renderStats();
  renderHistory();
}
function renderCalendar() {
  const y = state.view.getFullYear(), m = state.view.getMonth();
  $("monthTitle").textContent = `${y}年${m+1}月`;
  const first = new Date(y,m,1).getDay(), count = new Date(y,m+1,0).getDate(), today = new Date();
  let html = "";
  for (let i=0;i<first;i++) html += '<div class="day empty"></div>';
  for (let d=1;d<=count;d++) {
    const date = new Date(y,m,d); let cls = "day";
    const dayStart = new Date(y,m,d,0,0,0,0);
    const dayEnd = new Date(y,m,d+1,0,0,0,0);
    const periods = (state.sessions || []).filter(item => {
      const start = new Date(item.start_at);
      // 完了済みの期間は予定終了日(end_at)ではなく、実際の解除日時(released_at)までを実績として表示する。
      const actualEnd = item.status === "completed" && item.released_at
        ? new Date(item.released_at)
        : new Date(item.end_at);
      return start < dayEnd && actualEnd >= dayStart;
    });
    if (periods.some(item => item.status === "completed")) cls += " period-done";
    if (periods.some(item => item.status === "active")) cls += " period-active";
    if (date.toDateString() === today.toDateString()) cls += " today";
    if (date > today) cls += " future";
    html += `<div class="${cls}" title="${periods.length ? (periods.some(item => item.status === 'completed') ? '過去の期間' : '現在の期間') : ''}">${d}</div>`;
  }
  $("calendar").innerHTML = html;
}
function renderHistory() {
  const rows = state.showAllHistory ? state.history : state.history.slice(0,8);
  $("historyList").innerHTML = rows.length ? rows.map(row => {
    const details = row.details || {};
    const value = details.label || "";
    const actor = details.actor_role === "manager" ? "管理者" : details.actor_role === "member" ? "被管理者" : "操作者情報なし";
    const time = new Date(row.created_at).toLocaleString("ja-JP");
    const before = details.before_end ? new Date(details.before_end).toLocaleString("ja-JP") : "記録なし";
    const after = details.after_end ? new Date(details.after_end).toLocaleString("ja-JP") : "記録なし";
    const detailLine = [details.change_text, details.before_end || details.after_end ? `変更前：${before} ／ 変更後：${after}` : ""].filter(Boolean).join("\n");
    return `<div class="history-item"><span class="history-icon">↗</span><div><b>${escapeHtml(row.action)}</b><small>${escapeHtml(actor)} · ${escapeHtml(time)}</small>${detailLine ? `<small class="history-detail">${escapeHtml(detailLine).replace(/\n/g,"<br>")}</small>` : ""}</div><em>${escapeHtml(value)}</em></div>`;
  }).join("") : '<p class="demo-note">まだ履歴はありません。</p>';
  $("historyBtn").textContent = state.showAllHistory ? "最近だけ見る" : "すべて見る";
}
function durationDays(startValue, endValue) {
  const start = new Date(startValue).getTime(), end = new Date(endValue).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.max(1, Math.floor((end - start) / 86400000));
}
function renderStats() {
  const completed = (state.sessions || []).filter(s => s.status === "completed" && s.released_at);
  const durations = completed.map(s => durationDays(s.start_at, s.released_at)).filter(n => n > 0);
  const total = durations.reduce((sum,n) => sum+n,0);
  const best = durations.length ? Math.max(...durations) : 0;
  const average = durations.length ? Math.round(total / durations.length * 10) / 10 : 0;
  const active = (state.sessions || []).find(s => s.status === "active");
  const current = active ? Math.max(0, Math.floor((Date.now() - new Date(active.start_at).getTime()) / 86400000)) : null;
  $("statTotalDays").innerHTML = `${total}<span>日</span>`;
  $("statBestDays").innerHTML = `${best}<span>日</span>`;
  $("statAverageDays").innerHTML = `${average}<span>日</span>`;
  $("statCompleted").innerHTML = `${completed.length}<span>回</span>`;
  $("statCurrentDays").textContent = current === null ? "—" : `${current}日`;
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function applyRole(role) {
  state.role = role;
  $("roleLabel").textContent = role === "manager" ? "管理者" : "被管理者";
  $("managerActions").classList.toggle("hidden", role !== "manager");
  $("memberActions").classList.toggle("hidden", role !== "member");
  update();
}
function showLogin(message="") {
  $("loginScreen").classList.remove("hidden");
  $("appShell").classList.add("hidden");
  $("loginForm").classList.remove("hidden");
  $("registerForm").classList.add("hidden");
  $("loginError").textContent = message;
}
function showApp(profile) {
  currentProfile = profile;
  $("loginScreen").classList.add("hidden");
  $("appShell").classList.remove("hidden");
  $("accountLabel").textContent = profile.username || "";
  applyRole(profile.role);
}
async function loadProfile(user) {
  const {data,error} = await supabaseClient.from("profiles")
    .select("username, role, pair_id").eq("id",user.id).single();
  if (error) throw error;
  if (!data || !["manager","member"].includes(data.role)) throw new Error("プロフィール情報を確認できません");
  return data;
}
async function loadSharedData(showErrors=false) {
  if (!currentProfile || refreshInProgress) return;
  refreshInProgress = true;
  try {
    const {data: sessions,error} = await supabaseClient.from("sessions")
      .select("id,pair_id,start_at,end_at,status,release_permitted,released_at,created_at")
      .eq("pair_id",currentProfile.pair_id).order("created_at",{ascending:false}).limit(200);
    if (error) throw error;
    state.sessions = sessions || [];
    const session = state.sessions.find(item => item.status === "active") || null;
    // 完了済みの期間もカレンダー用に保持し、現在の表示だけ待機状態にする。
    state.sessionId = session?.id || null;
    if (session) {
      state.start = new Date(session.start_at);
      state.end = new Date(session.end_at);
      state.active = true;
      state.permit = !!session.release_permitted;
    } else {
      state.start = new Date();
      state.end = new Date(Date.now()+30*86400000);
      state.active = false;
      state.permit = false;
    }
    const {data: history,error: historyError} = await supabaseClient.from("history")
      .select("id,action,details,created_at").eq("pair_id",currentProfile.pair_id)
      .order("created_at",{ascending:false}).limit(30);
    if (historyError) throw historyError;
    state.history = history || [];
    update();
  } catch (error) {
    console.error("Shared data load failed:",error);
    if (showErrors) toast("共有データを読み込めません。SQL設定を確認してください。");
  } finally { refreshInProgress = false; }
}
async function addHistory(action,label,extra={}) {
  const userResult = await supabaseClient.auth.getUser();
  const {error} = await supabaseClient.from("history").insert({
    pair_id: currentProfile.pair_id,
    session_id: state.sessionId,
    actor_id: userResult.data.user.id,
    action,
    details: {label,actor_role:currentProfile.role,...extra}
  });
  if (error) throw error;
}
async function saveSession(changes, action, label, isNew=false) {
  if (!currentProfile) throw new Error("ログイン状態を確認できません");
  let beforeEnd = null;
  let afterEnd = changes.end_at || null;
  let changeText = "";
  if (!isNew && state.sessionId) {
    beforeEnd = state.end.toISOString();
    if (afterEnd) {
      const deltaHours = Math.round((new Date(afterEnd).getTime() - state.end.getTime()) / 3600000);
      const sign = deltaHours >= 0 ? "+" : "−";
      const abs = Math.abs(deltaHours);
      changeText = `${sign}${Math.floor(abs/24)}日${abs%24}時間`;
    }
  }
  if (isNew) {
    const userResult = await supabaseClient.auth.getUser();
    const {data,error} = await supabaseClient.from("sessions").insert({
      pair_id: currentProfile.pair_id, start_at: changes.start_at, end_at: changes.end_at,
      status: "active", release_permitted: false, created_by: userResult.data.user.id
    }).select("id").single();
    if (error) throw error;
    state.sessionId = data.id;
    afterEnd = changes.end_at;
  } else {
    if (!state.sessionId) throw new Error("期間が設定されていません。先に新しい期間を設定してください。");
    const {error} = await supabaseClient.from("sessions").update(changes).eq("id",state.sessionId).eq("pair_id",currentProfile.pair_id);
    if (error) throw error;
  }
  await addHistory(action,label,{
    before_end: beforeEnd, after_end: afterEnd,
    change_text: changeText,
    start_at: changes.start_at || state.start.toISOString()
  });
  await loadSharedData(true);
}
function openModal(type) {
  if (!state.sessionId && type !== "new") { toast("先に管理者が新しい期間を設定してください。"); return; }
  if (type === "shorten" && currentProfile.role !== "manager") return;
  $("modalBackdrop").classList.remove("hidden");
  $("durationFields").classList.toggle("hidden",type==="new");
  $("datetimeFields").classList.toggle("hidden",type!=="new");
  $("daysInput").value=1; $("hoursInput").value=0;
  const config = {
    extend:["期間を延長","追加する日数と時間を指定してください。","延長する"],
    shorten:["期間を短縮","短縮する日数と時間を指定してください。","短縮する"],
    new:["新しい期間を設定","開始日時と終了日時を指定してください。","期間を開始する"]
  }[type];
  $("modalTitle").textContent=config[0]; $("modalDescription").textContent=config[1]; $("modalSubmit").textContent=config[2];
  if(type==="new") { $("newStart").value=toLocalInput(new Date()); $("newEnd").value=toLocalInput(new Date(Date.now()+30*86400000)); }
  $("modalSubmit").onclick=async()=>{
    const button=$("modalSubmit"); button.disabled=true;
    try {
      if(type==="new") {
        const start=new Date($("newStart").value), end=new Date($("newEnd").value);
        if(!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end<=start) throw new Error("終了日時は開始日時より後にしてください。");
        await saveSession({start_at:start.toISOString(),end_at:end.toISOString()},"新しい期間を設定","開始",true);
      } else {
        const amount=(Number($("daysInput").value)||0)*24+(Number($("hoursInput").value)||0);
        if(amount<=0 || !Number.isInteger(amount)) throw new Error("1時間以上を指定してください。");
        const nextEnd=new Date(state.end.getTime()+(type==="extend"?1:-1)*amount*3600000);
        if(nextEnd<=state.start) throw new Error("終了日時は開始日時より後にしてください。");
        await saveSession({end_at:nextEnd.toISOString()},type==="extend"?"期間を延長":"期間を短縮",`${type==="extend"?"＋":"－"}${amount}時間`);
      }
      closeModal(); toast("変更を保存しました");
    } catch(error) { console.error(error); toast(error.message||"保存に失敗しました"); }
    finally { button.disabled=false; }
  };
}
function closeModal(){ $("modalBackdrop").classList.add("hidden"); }

async function refreshPairStatus() {
  if (!currentProfile || currentProfile.role!=="manager") return;
  const {count,error}=await supabaseClient.from("profiles").select("id",{count:"exact",head:true})
    .eq("pair_id",currentProfile.pair_id).eq("role","member");
  if(error) { console.error(error); return; }
  const registered=(count||0)>0;
  $("inviteBtn").disabled=registered;
  $("inviteBtn").querySelector("b").textContent=registered?"被管理者登録済み":"被管理者を招待";
  $("inviteBtn").querySelector("small").textContent=registered?"このペアには登録済みです":"招待コードを発行・コピー";
}
function subscribeRealtime() {
  if (realtimeChannel) supabaseClient.removeChannel(realtimeChannel);
  realtimeChannel = supabaseClient.channel("pair-sync-"+currentProfile.pair_id)
    .on("postgres_changes",{event:"*",schema:"public",table:"sessions",filter:`pair_id=eq.${currentProfile.pair_id}`},()=>loadSharedData())
    .on("postgres_changes",{event:"*",schema:"public",table:"history",filter:`pair_id=eq.${currentProfile.pair_id}`},()=>loadSharedData())
    .subscribe();
}
async function initializeAuth() {
  if(SUPABASE_URL.includes("YOUR_PROJECT_REF") || SUPABASE_PUBLISHABLE_KEY.includes("YOUR_SUPABASE")) {
    showLogin("app.jsのPublishable keyを設定してください。"); return;
  }
  supabaseClient=window.supabase.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
  const {data:{session},error}=await supabaseClient.auth.getSession();
  if(error){showLogin("ログイン状態を確認できませんでした。");return;}
  if(!session){showLogin();return;}
  try {
    showApp(await loadProfile(session.user));
    await Promise.all([loadSharedData(true),refreshPairStatus()]);
    subscribeRealtime();
  } catch(error) { console.error(error); showLogin("アカウント情報を読み込めません。Supabaseの設定を確認してください。"); }
}

$("loginForm").addEventListener("submit",async(event)=>{
  event.preventDefault();
  const username=$("loginUsername").value.trim().toLowerCase(), password=$("loginPassword").value;
  if(!/^[a-zA-Z0-9_-]{3,20}$/.test(username)){ $("loginError").textContent="ユーザーIDは3〜20文字で入力してください。"; return; }
  const button=$("loginButton"); button.disabled=true; button.textContent="ログイン中…"; $("loginError").textContent="";
  try {
    const {data,error}=await supabaseClient.auth.signInWithPassword({email:username+"@control-app.invalid",password});
    if(error) throw error;
    showApp(await loadProfile(data.user));
    await Promise.all([loadSharedData(true),refreshPairStatus()]);
    subscribeRealtime();
  } catch(error) { console.error(error); $("loginError").textContent=error.message?.includes("Invalid login")?"ユーザーIDまたはパスワードが違います。":"ログインできませんでした。入力内容とSupabase設定を確認してください。"; }
  finally {button.disabled=false;button.textContent="ログイン";}
});
$("showRegisterBtn").onclick=()=>{ $("loginForm").classList.add("hidden"); $("registerForm").classList.remove("hidden"); $("registerError").textContent=""; };
$("backToLoginBtn").onclick=()=>{ $("registerForm").classList.add("hidden"); $("loginForm").classList.remove("hidden"); };
$("registerForm").addEventListener("submit",async(event)=>{
  event.preventDefault();
  const invitationCode=$("registerCode").value.trim().toUpperCase(), username=$("registerUsername").value.trim().toLowerCase(), password=$("registerPassword").value;
  if(!/^[A-HJ-NP-Z2-9]{8}$/.test(invitationCode)){ $("registerError").textContent="招待コードは8桁で入力してください。";return; }
  if(!/^[a-zA-Z0-9_-]{3,20}$/.test(username)){ $("registerError").textContent="ユーザーIDは3〜20文字で入力してください。";return; }
  if(password.length<10){ $("registerError").textContent="パスワードは10文字以上にしてください。";return; }
  const button=$("registerButton");button.disabled=true;button.textContent="登録中…";
  try {
    const response=await fetch(`${SUPABASE_URL}/functions/v1/register-member`,{method:"POST",headers:{"Content-Type":"application/json","apikey":SUPABASE_PUBLISHABLE_KEY},body:JSON.stringify({username,password,invitationCode})});
    const result=await response.json(); if(!response.ok||!result.success) throw new Error(result.error||"登録に失敗しました");
    $("loginUsername").value=username; $("loginPassword").value=""; $("registerCode").value=""; $("registerPassword").value="";
    $("registerForm").classList.add("hidden"); $("loginForm").classList.remove("hidden"); $("loginError").textContent="登録できました。設定したパスワードでログインしてください。";
  } catch(error){ $("registerError").textContent=error.message||"登録に失敗しました。"; }
  finally{button.disabled=false;button.textContent="アカウントを作成";}
});

$("extendBtn").onclick=()=>openModal("extend");
$("memberExtendBtn").onclick=()=>openModal("extend");
$("shortenBtn").onclick=()=>openModal("shorten");
$("newSessionBtn").onclick=()=>openModal("new");
$("permitBtn").onclick=async()=>{
  if(currentProfile?.role!=="manager"||!state.sessionId){toast("操作できる期間がありません。");return;}
  const next=!state.permit;
  if(next && !confirm("被管理者に解除を許可しますか？\n許可すると、被管理者は期間終了前でも解除できます。")) return;
  try {const {error}=await supabaseClient.from("sessions").update({release_permitted:next}).eq("id",state.sessionId);
    if(error)throw error; await addHistory(next?"解除許可を付与":"解除許可を取消",next?"許可":"取消",{before_end:state.end.toISOString(),after_end:state.end.toISOString(),change_text:"終了日時の変更なし"}); await loadSharedData(true);toast(next?"解除許可を出しました":"解除許可を取り消しました");
  } catch(error){console.error(error);toast("変更を保存できませんでした。SQL設定を確認してください。");}
};
async function callAuthedFunction(name, body) {
  const {data:{session}} = await supabaseClient.auth.getSession();
  if (!session) throw new Error("ログイン状態を確認できません。再ログインしてください。");
  const response = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
    method:"POST", headers:{"Content-Type":"application/json","apikey":SUPABASE_PUBLISHABLE_KEY,"Authorization":`Bearer ${session.access_token}`},
    body:JSON.stringify(body || {})
  });
  const result = await response.json().catch(()=>({}));
  if (!response.ok || !result.success) throw new Error(result.error || "処理に失敗しました。");
  return result;
}
$("releaseBtn").onclick=async()=>{
  if($("releaseBtn").disabled||!state.sessionId)return;
  if(!confirm("本当に解除しますか？\n次の画面で管理者が設定した暗証番号を表示します。"))return;
  const button=$("releaseBtn"); button.disabled=true;
  try {
    const result=await callAuthedFunction("reveal-release-pin",{});
    pendingReleasePin=result.pin;
    $("releasePinText").textContent=result.pin;
    $("releasePinError").textContent="";
    $("releasePinBackdrop").classList.remove("hidden");
  } catch(error) { console.error(error); toast(error.message || "暗証番号を取得できませんでした。"); }
  finally { update(); }
};
$("completeReleaseBtn").onclick=async()=>{
  if(!pendingReleasePin||!state.sessionId)return;
  const button=$("completeReleaseBtn"); button.disabled=true; button.textContent="解除処理中…";
  try {
    const releasedAt=new Date().toISOString();
    const {error}=await supabaseClient.from("sessions").update({status:"completed",released_at:releasedAt}).eq("id",state.sessionId);
    if(error)throw error;
    await addHistory("期間を解除","解除",{before_end:state.end.toISOString(),after_end:state.end.toISOString(),released_at:releasedAt,change_text:"実際の解除日時を記録"});
    pendingReleasePin=null; $("releasePinBackdrop").classList.add("hidden");
    await loadSharedData(true); toast("期間を終了しました");
  } catch(error){console.error(error);$("releasePinError").textContent=error.message||"解除を保存できませんでした。";}
  finally {button.disabled=false;button.textContent="確認して解除を完了する";}
};
$("cancelReleaseBtn").onclick=()=>{pendingReleasePin=null;$("releasePinBackdrop").classList.add("hidden");};
$("pinSettingsBtn").onclick=()=>{$("releasePinInput").value="";$("pinSettingsError").textContent="";$("pinSettingsBackdrop").classList.remove("hidden");};
$("closePinSettings").onclick=()=>$("pinSettingsBackdrop").classList.add("hidden");
$("saveReleasePin").onclick=async()=>{
  const pin=$("releasePinInput").value;
  if(!/^\d{4}$/.test(pin)){$("pinSettingsError").textContent="暗証番号は半角数字4桁で入力してください。";return;}
  const button=$("saveReleasePin");button.disabled=true;button.textContent="保存中…";
  try {await callAuthedFunction("set-release-pin",{pin});$("pinSettingsBackdrop").classList.add("hidden");toast("解除用暗証番号を保存しました");}
  catch(error){$("pinSettingsError").textContent=error.message||"保存できませんでした。";}
  finally{button.disabled=false;button.textContent="暗証番号を保存";}
};
$("closeModal").onclick=closeModal;
$("modalBackdrop").onclick=e=>{if(e.target===$("modalBackdrop"))closeModal();};
$("prevMonth").onclick=()=>{state.view.setMonth(state.view.getMonth()-1);renderCalendar();};
$("nextMonth").onclick=()=>{state.view.setMonth(state.view.getMonth()+1);renderCalendar();};
$("historyBtn").onclick=()=>{state.showAllHistory=!state.showAllHistory;renderHistory();};
$("navHistory").onclick=()=>{state.showAllHistory=true;renderHistory();document.querySelector(".history-panel").scrollIntoView({behavior:"smooth",block:"start"});};
$("navSettings").onclick=()=>{
  $("passwordBackdrop").classList.remove("hidden");
  $("passwordCurrent").value=""; $("passwordNew").value=""; $("passwordConfirm").value="";
  $("passwordError").textContent="";
};
$("closePasswordModal").onclick=()=>$("passwordBackdrop").classList.add("hidden");
$("passwordBackdrop").onclick=e=>{if(e.target===$("passwordBackdrop"))$("passwordBackdrop").classList.add("hidden");};
$("passwordForm").addEventListener("submit",async e=>{
  e.preventDefault();
  const current=$("passwordCurrent").value;
  const next=$("passwordNew").value;
  const confirmPassword=$("passwordConfirm").value;
  const errorBox=$("passwordError");
  errorBox.textContent="";
  if(next.length<10){errorBox.textContent="新しいパスワードは10文字以上にしてください。";return;}
  if(next!==confirmPassword){errorBox.textContent="新しいパスワードが一致しません。";return;}
  if(next===current){errorBox.textContent="現在と異なるパスワードを設定してください。";return;}
  const button=$("passwordSubmit"); button.disabled=true; button.textContent="変更中…";
  try {
    // 現在のパスワードを再認証してから変更する
    const {data:{user},error:userError}=await supabaseClient.auth.getUser();
    if(userError||!user?.email) throw new Error("ログイン情報を確認できません。再ログインしてください。");
    const {error:verifyError}=await supabaseClient.auth.signInWithPassword({email:user.email,password:current});
    if(verifyError) throw new Error("現在のパスワードが正しくありません。");
    const {error:updateError}=await supabaseClient.auth.updateUser({password:next});
    if(updateError) throw updateError;
    $("passwordBackdrop").classList.add("hidden"); toast("パスワードを変更しました");
  } catch(error) { console.error("Password change failed:",error); errorBox.textContent=error.message||"パスワードを変更できませんでした。"; }
  finally {button.disabled=false;button.textContent="パスワードを変更";}
});
$("inviteBtn").onclick=()=>{ $("inviteBackdrop").classList.remove("hidden");$("inviteCodeBox").classList.add("hidden");$("inviteError").textContent="";$("createInviteBtn").classList.remove("hidden"); };
$("closeInviteModal").onclick=()=>$("inviteBackdrop").classList.add("hidden");
$("inviteBackdrop").onclick=e=>{if(e.target===$("inviteBackdrop"))$("inviteBackdrop").classList.add("hidden");};
$("createInviteBtn").onclick=async()=>{
  const button=$("createInviteBtn");button.disabled=true;button.textContent="発行中…";
  try {const {data:{session}}=await supabaseClient.auth.getSession();if(!session)throw new Error("再ログインしてください。");
    const response=await fetch(`${SUPABASE_URL}/functions/v1/create-invitation`,{method:"POST",headers:{"Content-Type":"application/json","apikey":SUPABASE_PUBLISHABLE_KEY,"Authorization":`Bearer ${session.access_token}`},body:JSON.stringify({})});
    const result=await response.json();if(!response.ok||!result.success)throw new Error(result.error||"発行に失敗しました");
    $("inviteCodeText").textContent=result.code;$("inviteExpiry").textContent=`有効期限：${new Date(result.expires_at).toLocaleString("ja-JP")}`;$("inviteCodeBox").classList.remove("hidden");$("createInviteBtn").classList.add("hidden");
  } catch(error){$("inviteError").textContent=error.message||"招待コードを発行できませんでした。";}
  finally{button.disabled=false;button.textContent="招待コードを発行";}
};
$("copyInviteBtn").onclick=async()=>{try{await navigator.clipboard.writeText($("inviteCodeText").textContent);toast("招待コードをコピーしました");}catch{toast("コードを長押ししてコピーしてください");}};
$("logoutBtn").onclick=async()=>{
  if(realtimeChannel)await supabaseClient.removeChannel(realtimeChannel);
  const {error}=await supabaseClient.auth.signOut();if(error){toast("ログアウトできませんでした");return;}
  currentProfile=null;state.sessionId=null;showLogin("ログアウトしました。");
};

initializeAuth();
setInterval(()=>{update();},10000);
setInterval(()=>{if(currentProfile)loadSharedData();},30000);
