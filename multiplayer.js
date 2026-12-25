(() => {
  const URL = "https://ajqxbilfdxwgnsvlwjwv.supabase.co";
  const KEY = "sb_publishable_3dkNrSZl46Fp-_HnwhIFvw_QcDKO212";
  const db = window.supabase.createClient(URL, KEY);
  const $ = id => document.getElementById(id);
  let user, room, channel, players = [], host = false, currentRound = null, roundTimer = null, roundClock = null, roundNo = 0, mpSkipped = false, mpSuggestionTimer = null, mpSuggestionSeq = 0, mpAudioPlaying = false, mpSkipAdvancingRound = null;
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
        settings: { rounds:10, duration:30, region:"domestic", genre:"Hitovi", mode:$("mpMode").value||"classic", playlistText:"" }
      }).select().single();
      if (error) throw error;
      const { error: pe } = await db.from("sekunda_players").insert({
        room_id:r.id, user_id:user.id, nickname, avatar:"🎧", ready:true
      });
      if (pe) throw pe;
      await enter(r);
    } catch (e) { status(String(e.message||"").toLowerCase().includes("anonymous") ? "U Supabase podešavanjima uključi Auth → Sign In / Providers → Anonymous Sign-ins." : (e.message || "Kreiranje sobe nije uspelo.")); }
  }
  async function join() {
    const nickname = $("mpNick").value.trim(), roomCode = $("mpCode").value.trim().toUpperCase();
    if (!nickname || roomCode.length !== 5) return status("Unesi nadimak i kod od 5 znakova.");
    try {
      await auth();
      const { data:r, error } = await db.rpc("sekunda_find_room",{p_code:roomCode});
      if (error || !r) throw new Error("Soba nije pronađena, puna je ili je partija počela.");
      const { error: pe } = await db.from("sekunda_players").insert({room_id:r.id,user_id:user.id,nickname,avatar:"🎧"});
      if (pe && pe.code !== "23505") throw pe;
      await enter(r);
    } catch (e) { status(String(e.message||"").toLowerCase().includes("anonymous") ? "U Supabase podešavanjima uključi Auth → Sign In / Providers → Anonymous Sign-ins." : (e.message || "Pridruživanje nije uspelo.")); }
  }
  async function enter(r) {
    room = r; host = r.host_id === user.id;
    $("mpRoomCode").textContent = r.code;
    $("mpHostSettings").classList.toggle("hidden",!host);
    $("mpStart").classList.toggle("hidden",!host);
    $("mpReady").classList.toggle("hidden",host);
    const s = r.settings || {};
    $("mpDuration").value = s.duration || 30; $("mpRegion").value = s.region || "domestic"; $("mpGenre").value = s.genre || "Hitovi"; $("mpMode").value=s.mode||"classic"; $("mpPlaylist").value=s.playlistText||""; updateModeSettings();
    show("mpLobby");
    await refresh(); await loadChat();
    if (channel) await db.removeChannel(channel);
    channel = db.channel("sekunda-room-"+r.id)
      .on("postgres_changes",{event:"*",schema:"public",table:"sekunda_players",filter:"room_id=eq."+r.id},refresh)
      .on("postgres_changes",{event:"*",schema:"public",table:"sekunda_rooms",filter:"id=eq."+r.id},async payload => {
        if (payload.new) { room=payload.new; host=room.host_id===user.id; $("mpHostSettings").classList.toggle("hidden",!host); $("mpStart").classList.toggle("hidden",!host); $("mpReady").classList.toggle("hidden",host); if(room.status==="finished") await podium(); else if(room.status==="playing" && room.game_state?.round_id && room.game_state.round_id!==currentRound?.id) await openRound(room.game_state.round_id); }
      })
       .on("postgres_changes",{event:"INSERT",schema:"public",table:"sekunda_rounds",filter:"room_id=eq."+r.id},payload => { openRound(payload.new.id); })
      .on("postgres_changes",{event:"INSERT",schema:"public",table:"sekunda_chat",filter:"room_id=eq."+r.id},payload => {
        const body=String(payload.new.body||"");
        if(body.startsWith("__sekunda_skip__:")||body.startsWith("__sekunda_done__:")){
          checkRoundComplete(body.slice(body.indexOf(":")+1));
          return;
        }
        $("mpChat").insertAdjacentHTML("beforeend",'<div class="mp-chat-line"><b>'+safe(payload.new.nickname)+'</b> '+safe(body)+'</div>');
        $("mpChat").scrollTop=$("mpChat").scrollHeight;
      }).subscribe();
    if(room.status==="playing" && room.game_state?.round_id) await openRound(room.game_state.round_id);
    else if(room.status==="finished") await podium();
  }
  async function refresh() {
    if (!room) return;
    const {data,error}=await db.from("sekunda_players").select("*").eq("room_id",room.id).order("joined_at");
    if(error)return; players=data||[];
    $("mpCount").textContent=players.length+"/8";
    $("mpPlayers").innerHTML=players.map(p=>'<div class="mp-player"><div style="font-size:25px">'+safe(p.avatar)+'</div><strong>'+safe(p.nickname)+(p.user_id===room.host_id?' 👑':'')+'</strong><div class="mp-state">'+(p.ready?'● SPREMAN':'○ ČEKA')+'</div><div class="small">'+p.score+' poena</div></div>').join("");
    const board=[...players].sort((a,b)=>(Number(b.score)||0)-(Number(a.score)||0));
    const renderBoard=(list,compact=false)=>{
      if(!list.length)return '<div class="mp-rank-empty">Još nema rezultata.</div>';
      const max=Math.max(1,...list.map(p=>Number(p.score)||0));
      return (compact?'<div class="mp-round-title">Rezultati uživo</div>':'')+list.map((p,i)=>{
        const points=Math.max(0,Number(p.score)||0),width=Math.max(points>0?5:0,Math.round(points/max*100));
        const medal=["🥇","🥈","🥉"][i]||String(i+1);
        return '<div class="mp-rank-row '+(p.user_id===user?.id?'mp-rank-me':'')+'"><div class="mp-rank-number">'+medal+'</div><div class="mp-rank-main"><div class="mp-rank-name">'+safe(p.nickname)+(p.user_id===room.host_id?'<span class="mp-rank-host">HOST</span>':'')+'</div><div class="mp-rank-sub"><div class="mp-rank-fill" style="width:'+width+'%"></div></div></div><div class="mp-rank-score">'+points+'<small>POENA</small></div></div>';
      }).join("");
    };
    $("mpBoard").innerHTML=renderBoard(board);
    if($("mpRoundBoard")) $("mpRoundBoard").innerHTML=renderBoard(board,true);
    const allReady=players.length>1&&players.every(p=>p.ready);
    $("mpStart").disabled=!allReady;
    $("mpNotice").textContent=players.length<2?"Potrebna su najmanje 2 igrača.":allReady?"Svi su spremni. Domaćin može da pokrene partiju.":"Čekamo da svi budu spremni.";
    $("mpReady").textContent=me()?.ready?"Poništi spremnost":"Spreman sam";
  }
  async function loadChat() {
    const {data}=await db.from("sekunda_chat").select("*").eq("room_id",room.id).order("created_at").limit(60);
    $("mpChat").innerHTML=(data||[]).filter(m=>!String(m.body||"").startsWith("__sekunda_skip__:")&&!String(m.body||"").startsWith("__sekunda_done__:")).map(m=>'<div class="mp-chat-line"><b>'+safe(m.nickname)+'</b> '+safe(m.body)+'</div>').join("");
  }
  async function send() {
    const body=$("mpMessage").value.trim(), p=me(); if(!body||!p)return;
    const {error}=await db.from("sekunda_chat").insert({room_id:room.id,user_id:user.id,nickname:p.nickname,body});
    if(error)$("mpNotice").textContent="Greška pri slanju poruke: "+error.message; else $("mpMessage").value="";
  }
  async function toggleReady() { const p=me(); if(p) await db.from("sekunda_players").update({ready:!p.ready}).eq("id",p.id); }
  function updateModeSettings(){
    const playlistMode=$("mpMode").value==="multilista";
    $("mpClassicSettings").classList.toggle("hidden",playlistMode);
    $("mpMultilistaSettings").classList.toggle("hidden",!playlistMode);
  }
  async function saveSettings() {
    const settings={...(room.settings||{}),rounds:10,duration:Number($("mpDuration").value),region:$("mpRegion").value,genre:$("mpGenre").value,mode:$("mpMode").value,playlistText:$("mpPlaylist").value.trim()};
    if(settings.mode==="multilista"&&!settings.playlistText) {$("mpNotice").textContent="Nalepi Spotify listu pesama pre čuvanja.";return;}
    const {error}=await db.from("sekunda_rooms").update({settings}).eq("id",room.id);
    if(!error)room.settings=settings;
    $("mpNotice").textContent=error?error.message:"Podešavanja sačuvana.";
  }
  async function loadMultilista(){
    const lines=String(room.settings?.playlistText||"").split(/\r?\n/).map(x=>x.trim()).filter(Boolean).slice(0,30);
    if(!lines.length)throw new Error("Domaćin nije uneo Spotify plejlistu.");
    pool=[];
    let done=0;
    $("mpNotice").textContent="Učitavam Multilistu 0/"+lines.length+"…";
    const jobs=lines.map(async line=>{
      const parts=line.split(/\s+[—–-]\s+/);
      const artist=(parts.shift()||"").trim(),title=parts.join(" — ").trim();
      if(!artist||!title)return;
      try{
        const found=await Promise.race([search((artist+" "+title).trim(),artist,title),new Promise((_,reject)=>setTimeout(()=>reject(new Error("Pretraga je istekla.")),16000))]);
        if(found?.length){const picked=typeof rankPlaylistResult==="function"?rankPlaylistResult(found,artist,title):found[0];pool.push({...picked,artist:{name:artist},title});}
      }catch(e){console.warn("Multilista track failed:",line,e);}
      finally{done++;$("mpNotice").textContent="Učitavam Multilistu "+done+"/"+lines.length+" · "+pool.length+" pronađenih";}
    });
    await Promise.all(jobs);
    pool=[...new Map(pool.filter(x=>x?.videoId).map(x=>[x.videoId,x])).values()];
    if(!pool.length)throw new Error("Nijedna pesma sa plejliste nije pronađena. Proveri format ili pokušaj ponovo.");
    mode="playlist";
  }
  async function start() {
    if(!host||players.length<2||!players.every(p=>p.ready))return;
    $("mpNotice").textContent="Učitavam pesme za partiju…";
    try {
      region=$("mpRegion").value; genre=$("mpGenre").value;
      const selectedMode=$("mpMode").value;
      const playlistText=$("mpPlaylist").value.trim();
      roomSettings={...(room.settings||{}),rounds:10,duration:Number($("mpDuration").value),region,genre,mode:selectedMode,playlistText};
      if(selectedMode==="multilista"){if(!playlistText)throw new Error("Nalepi Spotify plejlistu u podešavanja.");await db.from("sekunda_rooms").update({settings:roomSettings}).eq("id",room.id);room.settings=roomSettings;await loadMultilista();}
      else {mode="classic";await loadClassic({multiplayer:true});}
      if(!pool||!pool.length)throw new Error("Nije pronađena nijedna pesma. Pokušaj ponovo.");
      const {error}=await db.from("sekunda_rooms").update({status:"playing",settings:roomSettings,game_state:{phase:"starting",round:1,total_rounds:10}}).eq("id",room.id);
      if(error)throw error;
      await launchRound(1);
    } catch(e) { await db.from("sekunda_rooms").update({status:"lobby",game_state:{}}).eq("id",room.id); $("mpNotice").textContent="Ne mogu da pokrenem partiju: "+(e.message||e); show("mpLobby"); }
  }
  async function launchRound(n) {
    if(!host)return;
    if(n>10){await db.from("sekunda_rooms").update({status:"finished",game_state:{phase:"finished",round:10}}).eq("id",room.id);return;}
    if(!pool||!pool.length){ if(room.settings?.mode==="multilista")await loadMultilista();else{region=room.settings?.region||"domestic";genre=room.settings?.genre||"Hitovi";await loadClassic({multiplayer:true});} }
    const {data:played,error:playedError}=await db.from("sekunda_rounds").select("video_id").eq("room_id",room.id);
    if(playedError)throw playedError;
    const alreadyPlayed=new Set((played||[]).map(x=>x.video_id));
    const available=[...new Map(pool.filter(x=>x.videoId&&!alreadyPlayed.has(x.videoId)).map(x=>[x.videoId,x])).values()];
    if(!available.length)throw new Error("Nema više različitih pesama u ovom izboru. Promeni žanr ili region pre nove partije.");
    const picked=available[Math.floor(Math.random()*available.length)];
    const {data,error}=await db.rpc("sekunda_start_round",{p_room:room.id,p_round:n,p_video:picked.videoId,p_start:Math.max(0,picked.startSeconds||Math.floor(8+Math.random()*35)),p_artist:picked.artist?.name||picked.artist||"Nepoznat izvođač",p_title:picked.title});
    if(error)throw error;
    await openRound(data.round_id);
  }
  async function openRound(id) {
    if(currentRound?.id===id)return;
    const {data,error}=await db.from("sekunda_rounds").select("*").eq("id",id).single();
    if(error||!data)return;
    currentRound=data;roundNo=data.round_no;mpSkipped=false;mpSkipAdvancingRound=null;
    clearTimeout(roundTimer);clearInterval(roundClock);
    $("mpRoundLabel").textContent="RUNDA "+roundNo+" / 10";
    $("mpCountdown").textContent="3";$("mpGameStatus").textContent="Spremi se…";
    $("mpFeedback").textContent="";$("mpReveal").classList.add("hidden");$("mpNextRound").classList.add("hidden");
    $("mpGuess").value="";$("mpGuess").disabled=false;$("mpSubmitGuess").disabled=false;$("mpSkip").disabled=false;$("mpSkip").textContent="PRESKOČI";setMpAudio(false);hideMpSuggestions();
    show("mpGame");
    const startAt=new Date(data.started_at).getTime(),deadline=new Date(data.deadline).getTime();
    let cueAttempts=0;
    const cuePlayer=()=>{
      if(playerReady&&player){
        try{
          player.cueVideoById({videoId:data.video_id,startSeconds:Number(data.start_seconds)||0});
          const wait=Math.max(0,startAt-Date.now());
          roundTimer=setTimeout(()=>{try{if(playerReady&&player)player.playVideo()}catch(e){}},wait+900);
        }catch(e){$("mpGameStatus").textContent="Ne mogu da učitam YouTube snimak."}
      } else if(cueAttempts++<50) setTimeout(cuePlayer,300);
      else $("mpGameStatus").textContent="YouTube plejer se nije učitao. Osveži stranicu.";
    };
    cuePlayer();
    const tick=()=>{
      const now=Date.now(),left=Math.max(0,deadline-now),toStart=Math.max(0,startAt-now);
      $("mpCountdown").textContent=toStart>0?String(Math.ceil(toStart/1000)):Math.ceil(left/1000);
      $("mpTimeBar").style.width=(100*left/Math.max(1,deadline-startAt))+"%";
      $("mpGameStatus").textContent=toStart>0?"Sinhronizacija…":left>0?"Pogodi što brže!":"Vreme je isteklo.";
      if(left<=0){clearInterval(roundClock);revealRound();}
    };
    tick();roundClock=setInterval(tick,100);
    await refresh();
  }
  function hideMpSuggestions(){const box=$("mpSuggestions");if(box){box.classList.add("hidden");box.innerHTML="";}}
  function renderMpSuggestions(){
    const q=$("mpGuess").value.trim().toLocaleLowerCase("sr"),seq=++mpSuggestionSeq;
    clearTimeout(mpSuggestionTimer);
    if(!q||mpSkipped||!currentRound){hideMpSuggestions();return;}
    const local=(pool||[]).filter(t=>{
      const artist=typeof t.artist==="string"?t.artist:(t.artist?.name||"");
      return (artist+" "+t.title).toLocaleLowerCase("sr").includes(q);
    });
    const box=$("mpSuggestions");
    const paint=items=>{
      if(seq!==mpSuggestionSeq||$("mpGuess").value.trim().toLocaleLowerCase("sr")!==q)return;
      const unique=[...new Map(items.map(t=>[t.videoId,t])).values()].slice(0,10);
      if(!unique.length){hideMpSuggestions();return;}
      box.innerHTML=unique.map(t=>{
        const artist=typeof t.artist==="string"?t.artist:(t.artist?.name||"");
        return '<button type="button" class="suggestion" data-id="'+safe(t.videoId)+'"><span class="artist">'+safe(artist)+'</span><span class="sep">—</span><span class="track">'+safe(t.title)+'</span></button>';
      }).join("");
      box.classList.remove("hidden");
      box.querySelectorAll("button").forEach(b=>b.onclick=()=>{
        const t=unique.find(x=>x.videoId===b.dataset.id);
        if(t){$("mpGuess").value=String(t.title||"").trim();hideMpSuggestions();submitGuess();}
      });
    };
    paint(local);
    if(q.length>=3&&mode!=="playlist")mpSuggestionTimer=setTimeout(async()=>{
      try{const found=await search($("mpGuess").value.trim());if(seq!==mpSuggestionSeq)return;paint([...local,...found]);}
      catch(e){console.warn("Multiplayer autocomplete failed",e);}
    },450);
  }
  function setMpAudio(playing){
    mpAudioPlaying=playing;
    const b=$("mpPlayAudio");
    if(b){b.textContent=playing?"Ⅱ Pauziraj pesmu":"▶ Pusti pesmu";b.setAttribute("aria-pressed",String(playing));}
  }
  function toggleMpAudio(){
    try{if(!playerReady||!player)return;if(mpAudioPlaying){player.pauseVideo();setMpAudio(false);}else{player.playVideo();setMpAudio(true);}}catch(e){$("mpGameStatus").textContent="Ne mogu da promenim reprodukciju.";}
  }
  async function checkRoundComplete(roundId){
    if(!host||!room||!currentRound||currentRound.id!==roundId||mpSkipAdvancingRound===roundId)return;
    const markers=["__sekunda_skip__:"+roundId,"__sekunda_done__:"+roundId];
    const {data,error}=await db.from("sekunda_chat").select("user_id,body").eq("room_id",room.id).in("body",markers);
    if(error){console.warn("Round completion sync failed:",error);return;}
    const completed=new Set((data||[]).map(x=>x.user_id));
    if(!players.length||players.some(p=>!completed.has(p.user_id))||mpSkipAdvancingRound===roundId)return;
    mpSkipAdvancingRound=roundId;
    $("mpGameStatus").textContent="Svi su završili. Sledeća pesma…";
    clearTimeout(roundTimer);clearInterval(roundClock);
    try{if(playerReady&&player)player.pauseVideo()}catch(e){}
    setMpAudio(false);
    await nextRound();
  }
  async function skipRound(){
    if(!currentRound||mpSkipped||$("mpGuess").disabled)return;
    mpSkipped=true;hideMpSuggestions();
    $("mpGuess").disabled=true;$("mpSubmitGuess").disabled=true;$("mpSkip").disabled=true;
    $("mpFeedback").textContent="Preskočio si. Čekamo ostale igrače…";
    try{if(playerReady&&player)player.pauseVideo()}catch(e){}
    setMpAudio(false);
    const marker="__sekunda_skip__:"+currentRound.id;
    const p=me();
    if(!p){$("mpFeedback").textContent="Ne mogu da potvrdim preskakanje — igrač nije pronađen.";return;}
    const {error}=await db.from("sekunda_chat").insert({room_id:room.id,user_id:user.id,nickname:p.nickname,body:marker});
    if(error){$("mpFeedback").textContent="Preskakanje nije registrovano: "+error.message;$("mpSkip").disabled=false;mpSkipped=false;return;}
    const {data}=await db.from("sekunda_chat").select("user_id").eq("room_id",room.id).eq("body",marker);
    const count=new Set((data||[]).map(x=>x.user_id)).size;
    $("mpFeedback").textContent="Preskočio si. "+count+"/"+players.length+" igrača preskočilo.";
    await checkRoundComplete(currentRound.id);
  }
  async function submitGuess() {
    const guess=$("mpGuess").value.trim();if(!guess||!currentRound||mpSkipped)return;hideMpSuggestions();
    $("mpSubmitGuess").disabled=true;
    const {data,error}=await db.rpc("sekunda_submit_guess",{p_round:currentRound.id,p_guess:guess});
    if(error){$("mpFeedback").textContent=error.message.includes("Already answered")?"Već si pogodio ovu rundu.":error.message;$("mpSubmitGuess").disabled=false;return;}
    if(data.correct){
      $("mpFeedback").textContent="TAČNO! +"+data.points+" poena";
      $("mpGuess").disabled=true;$("mpSubmitGuess").disabled=true;$("mpSkip").disabled=true;
      const marker="__sekunda_done__:"+currentRound.id;
      const p=me();
      if(p){const {error:markerError}=await db.from("sekunda_chat").insert({room_id:room.id,user_id:user.id,nickname:p.nickname,body:marker});if(markerError)console.warn("Round completion marker failed:",markerError);}
      await checkRoundComplete(currentRound.id);
    }
    else {$("mpFeedback").textContent="Nije tačno — pokušaj ponovo.";$("mpSubmitGuess").disabled=false;$("mpGuess").select();}
    await refresh();
  }
  async function revealRound() {
    if(!currentRound)return;
    const {data,error}=await db.rpc("sekunda_reveal_round",{p_round:currentRound.id});
    if(error){ roundTimer=setTimeout(revealRound,500); return; }
    hideMpSuggestions();$("mpReveal").textContent="Rešenje: "+data.artist+" — "+data.title;
    $("mpReveal").classList.remove("hidden");$("mpGuess").disabled=true;$("mpSubmitGuess").disabled=true;
    try{if(playerReady&&player)player.pauseVideo()}catch(e){}
    setMpAudio(false);
    await refresh();
    $("mpNextRound").classList.toggle("hidden",!host);
    $("mpGameStatus").textContent="Runda "+roundNo+" završena.";
  }
  async function nextRound() { if(!host)return; try { if(roundNo>=10){const {error}=await db.from("sekunda_rooms").update({status:"finished",game_state:{phase:"finished",round:10}}).eq("id",room.id);if(error)throw error;} else await launchRound(roundNo+1); } catch(e) { $("mpGameStatus").textContent="Greška pri pokretanju sledeće runde: "+(e.message||e); } }
  async function leave() {
    if(!room)return;
    $("mpLeave").disabled=true;
    $("mpLeave").textContent="Napustanje…";
    try {
      const {data,error}=await db.rpc("sekunda_leave_room",{p_room:room.id});
      if(error)throw error;
      if(!data?.left)throw new Error("Soba nije napuštena.");
      if(channel){await db.removeChannel(channel);channel=null;}
      clearTimeout(roundTimer);clearInterval(roundClock);
      currentRound=null;room=null;players=[];host=false;
      show("home");
    } catch(e) {
      $("mpNotice").textContent="Ne mogu da napustim sobu: "+(e.message||e);
    } finally {
      $("mpLeave").disabled=false;
      $("mpLeave").textContent="← Napusti sobu";
    }
  }
  async function again() {
    if(!host)return;
    const {error}=await db.rpc("sekunda_reset_game",{p_room:room.id});
    if(error){$("mpNotice").textContent="Reset nije uspeo: "+error.message;return;}
    currentRound=null;roundNo=0;clearTimeout(roundTimer);clearInterval(roundClock);
    $("mpNotice").textContent="Nova partija je spremna. Igrači mogu ponovo da se označe kao spremni.";
    show("mpLobby");await refresh();
  }
  async function podium() {
    await refresh();
    const sorted=[...players].sort((a,b)=>b.score-a.score).slice(0,3);
    $("mpWinners").innerHTML=sorted.map((p,i)=>'<div class="card"><div style="font-size:34px">'+["🥇","🥈","🥉"][i]+'</div><h2>'+safe(p.nickname)+'</h2><b>'+p.score+' poena</b></div>').join("");
    $("mpAgain").classList.toggle("hidden",!host); show("mpPodium");
  }
  async function restoreSession() {
    try {
      const {data:{session}}=await db.auth.getSession();
      if(!session)return;
      user=session.user;
      const {data:membership}=await db.from("sekunda_players").select("room_id").eq("user_id",user.id).order("joined_at",{ascending:false}).limit(1).maybeSingle();
      if(!membership)return;
      const {data:r}=await db.from("sekunda_rooms").select("*").eq("id",membership.room_id).maybeSingle();
      if(r)await enter(r);
    } catch(e) { console.warn("Multiplayer session restore failed",e); }
  }
  function bind() {
    $("mpCreate").onclick=create; $("mpJoin").onclick=join; $("mpReady").onclick=toggleReady;
    $("mpSave").onclick=saveSettings; $("mpMode").onchange=updateModeSettings; $("mpStart").onclick=start; $("mpLeave").onclick=leave;
    $("mpSend").onclick=send; $("mpMessage").onkeydown=e=>{if(e.key==="Enter")send()};
    $("mpAgain").onclick=again; $("mpPodiumAgain").onclick=again; $("mpPodiumLobby").onclick=()=>show("mpLobby");
    $("mpSubmitGuess").onclick=submitGuess; $("mpSkip").onclick=skipRound; $("mpGuess").addEventListener("input",renderMpSuggestions); $("mpGuess").addEventListener("focus",renderMpSuggestions); $("mpGuess").onkeydown=e=>{if(e.key==="Enter"){hideMpSuggestions();submitGuess()}if(e.key==="Escape")hideMpSuggestions()}; document.addEventListener("click",e=>{if(!e.target.closest("#mpGame .suggest-wrap"))hideMpSuggestions()});
    $("mpNextRound").onclick=nextRound; $("mpGameLeave").onclick=()=>show("mpLobby");
    $("mpPlayAudio").onclick=toggleMpAudio; 
    restoreSession();
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",bind);else bind();
})();
