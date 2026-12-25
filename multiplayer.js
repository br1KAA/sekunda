(() => {
  const URL = "https://ajqxbilfdxwgnsvlwjwv.supabase.co";
  const KEY = "sb_publishable_3dkNrSZl46Fp-_HnwhIFvw_QcDKO212";
  const db = window.supabase.createClient(URL, KEY);
  const $ = id => document.getElementById(id);
  let user, room, channel, players = [], host = false;
  const safe = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  const status = s => { if ($("mpStatus")) $("mpStatus").textContent = s; };
  async function auth() {
    const { data: { session } } = await db.auth.getSession();
    if (session) { user = session.user; return; }
    const { data, error } = await db.auth.signInAnonymously();
    if (error) throw error;
    user = data.user;
  }
  function code() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    return Array.from(crypto.getRandomValues(new Uint8Array(5)), n => chars[n % chars.length]).join("");
  }
  function me() { return players.find(p => p.user_id === user?.id); }
  async function create() {
    const nickname = $("mpNick").value.trim();
    if (!nickname) return status("Unesi nadimak.");
    try {
      await auth();
      const { data: r, error } = await db.from("sekunda_rooms").insert({
        code: code(), host_id: user.id,
        settings: { rounds:10, duration:30, region:"domestic", genre:"Hitovi" }
      }).select().single();
      if (error) throw error;
      const { error: pe } = await db.from("sekunda_players").insert({
        room_id:r.id, user_id:user.id, nickname, avatar:"🎧", ready:true
      });
      if (pe) throw pe;
      await enter(r);
    } catch (e) { status(e.message || "Kreiranje sobe nije uspelo."); }
  }
  async function join() {
    const nickname = $("mpNick").value.trim(), roomCode = $("mpCode").value.trim().toUpperCase();
    if (!nickname || roomCode.length !== 5) return status("Unesi nadimak i kod od 5 znakova.");
    try {
      await auth();
      const { data:r, error } = await db.from("sekunda_rooms").select("*").eq("code",roomCode).eq("status","lobby").single();
      if (error || !r) throw new Error("Soba nije pronađena ili je partija počela.");
      const { count } = await db.from("sekunda_players").select("*",{count:"exact",head:true}).eq("room_id",r.id);
      if ((count || 0) >= 8) throw new Error("Soba je puna (maksimalno 8 igrača).");
      const { error: pe } = await db.from("sekunda_players").insert({room_id:r.id,user_id:user.id,nickname,avatar:"🎧"});
      if (pe && pe.code !== "23505") throw pe;
      await enter(r);
    } catch (e) { status(e.message || "Pridruživanje nije uspelo."); }
  }
  async function enter(r) {
    room = r; host = r.host_id === user.id;
    $("mpRoomCode").textContent = r.code;
    $("mpHostSettings").classList.toggle("hidden",!host);
    $("mpStart").classList.toggle("hidden",!host);
    $("mpReady").classList.toggle("hidden",host);
    const s = r.settings || {};
    $("mpDuration").value = s.duration || 30; $("mpRegion").value = s.region || "domestic"; $("mpGenre").value = s.genre || "Hitovi";
    show("mpLobby");
    await refresh(); await loadChat();
    if (channel) await db.removeChannel(channel);
    channel = db.channel("sekunda-room-"+r.id)
      .on("postgres_changes",{event:"*",schema:"public",table:"sekunda_players",filter:"room_id=eq."+r.id},refresh)
      .on("postgres_changes",{event:"*",schema:"public",table:"sekunda_rooms",filter:"id=eq."+r.id},async payload => {
        if (payload.new) { room=payload.new; if(room.status==="finished") await podium(); }
      })
      .on("postgres_changes",{event:"INSERT",schema:"public",table:"sekunda_chat",filter:"room_id=eq."+r.id},payload => {
        $("mpChat").insertAdjacentHTML("beforeend",'<div class="mp-chat-line"><b>'+safe(payload.new.nickname)+'</b> '+safe(payload.new.body)+'</div>');
        $("mpChat").scrollTop=$("mpChat").scrollHeight;
      }).subscribe();
  }
  async function refresh() {
    if (!room) return;
    const {data,error}=await db.from("sekunda_players").select("*").eq("room_id",room.id).order("joined_at");
    if(error)return; players=data||[];
    $("mpCount").textContent=players.length+"/8";
    $("mpPlayers").innerHTML=players.map(p=>'<div class="mp-player"><div style="font-size:25px">'+safe(p.avatar)+'</div><strong>'+safe(p.nickname)+(p.user_id===room.host_id?' 👑':'')+'</strong><div class="mp-state">'+(p.ready?'● SPREMAN':'○ ČEKA')+'</div><div class="small">'+p.score+' poena</div></div>').join("");
    $("mpBoard").innerHTML=[...players].sort((a,b)=>b.score-a.score).map((p,i)=>'<div style="padding:5px">'+(i+1)+'. '+safe(p.nickname)+' — <b>'+p.score+'</b></div>').join("");
    const allReady=players.length>1&&players.every(p=>p.ready);
    $("mpStart").disabled=!allReady;
    $("mpNotice").textContent=players.length<2?"Potrebna su najmanje 2 igrača.":allReady?"Svi su spremni. Domaćin može da pokrene partiju.":"Čekamo da svi budu spremni.";
    $("mpReady").textContent=me()?.ready?"Poništi spremnost":"Spreman sam";
  }
  async function loadChat() {
    const {data}=await db.from("sekunda_chat").select("*").eq("room_id",room.id).order("created_at").limit(60);
    $("mpChat").innerHTML=(data||[]).map(m=>'<div class="mp-chat-line"><b>'+safe(m.nickname)+'</b> '+safe(m.body)+'</div>').join("");
  }
  async function send() {
    const body=$("mpMessage").value.trim(), p=me(); if(!body||!p)return;
    const {error}=await db.from("sekunda_chat").insert({room_id:room.id,user_id:user.id,nickname:p.nickname,body});
    if(error)$("mpNotice").textContent="Greška pri slanju poruke: "+error.message; else $("mpMessage").value="";
  }
  async function toggleReady() { const p=me(); if(p) await db.from("sekunda_players").update({ready:!p.ready}).eq("id",p.id); }
  async function saveSettings() {
    const settings={rounds:10,duration:Number($("mpDuration").value),region:$("mpRegion").value,genre:$("mpGenre").value};
    const {error}=await db.from("sekunda_rooms").update({settings}).eq("id",room.id);
    $("mpNotice").textContent=error?error.message:"Podešavanja sačuvana.";
  }
  async function start() {
    if(!host||players.length<2||!players.every(p=>p.ready))return;
    $("mpNotice").textContent="Pokretanje partije…";
    const {error}=await db.from("sekunda_rooms").update({status:"playing",game_state:{phase:"starting",round:1,total_rounds:10}}).eq("id",room.id);
    $("mpNotice").textContent=error?"Greška: "+error.message:"Partija je pokrenuta. Sinhronizovani meč još nije aktivan.";
  }
  async function leave() {
    if(!room)return;
    await db.from("sekunda_players").delete().eq("room_id",room.id).eq("user_id",user.id);
    if(host) await db.from("sekunda_rooms").delete().eq("id",room.id);
    if(channel) await db.removeChannel(channel);
    room=null; show("home");
  }
  async function again() {
    if(!host)return;
    await db.from("sekunda_players").update({score:0,ready:false}).eq("room_id",room.id);
    await db.from("sekunda_rooms").update({status:"lobby",game_state:{}}).eq("id",room.id);
    show("mpLobby");
  }
  async function podium() {
    await refresh();
    const sorted=[...players].sort((a,b)=>b.score-a.score).slice(0,3);
    $("mpWinners").innerHTML=sorted.map((p,i)=>'<div class="card"><div style="font-size:34px">'+["🥇","🥈","🥉"][i]+'</div><h2>'+safe(p.nickname)+'</h2><b>'+p.score+' poena</b></div>').join("");
    $("mpAgain").classList.toggle("hidden",!host); show("mpPodium");
  }
  function bind() {
    $("mpCreate").onclick=create; $("mpJoin").onclick=join; $("mpReady").onclick=toggleReady;
    $("mpSave").onclick=saveSettings; $("mpStart").onclick=start; $("mpLeave").onclick=leave;
    $("mpSend").onclick=send; $("mpMessage").onkeydown=e=>{if(e.key==="Enter")send()};
    $("mpAgain").onclick=again; $("mpPodiumAgain").onclick=again; $("mpPodiumLobby").onclick=()=>show("mpLobby");
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",bind);else bind();
})();
