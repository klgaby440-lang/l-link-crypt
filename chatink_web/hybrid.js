/* Chat Ink hybrid social interface — uses the existing Messages route and account session. */
(() => {
"use strict";
const API="https://llink-usz9.onrender.com";
const $=id=>document.getElementById(id);
const token=()=>localStorage.getItem("chatink-crypt-token")||sessionStorage.getItem("chatink-crypt-token")||"";
async function accessToken(){return token();}
function showAuthError(message){
 const error=$("ciAuthError");if(error)error.textContent=message;
 else status(message);
}
const headers=authToken=>({"Content-Type":"application/json","Authorization":"Bearer "+authToken});
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let me=null,activeTab="messages",activeGroup=null,groupPoll=null,call=null,pc=null,localStream=null,callPoll=null,lastSignal=0,lastIncoming="",authLoaded=false,pendingIce=[],appPresenceHandle=null;
const css=[
".ci-hybrid-tabs{display:flex;gap:7px;overflow:auto;padding:10px 0 13px;scrollbar-width:none}",
".ci-hybrid-tabs button{white-space:nowrap;border:1px solid var(--line);border-radius:18px;padding:9px 13px;background:var(--card);color:var(--ink);font:inherit;font-size:12px;font-weight:600}",
".ci-hybrid-tabs button.active{background:linear-gradient(120deg,#35c7d8,#6964e9);color:#fff;border-color:transparent}",
".ci-hybrid-panel{margin-top:8px}.ci-hybrid-grid{display:grid;gap:10px}",
".ci-hybrid-card{background:var(--card);border:1px solid var(--line);border-radius:17px;padding:13px}",
".ci-hybrid-muted{font-size:12px;color:var(--mut);line-height:1.5}",
".ci-hybrid-row{display:flex;align-items:center;gap:10px;min-width:0}.ci-hybrid-row>div:nth-child(2){min-width:0;flex:1}",
".ci-hybrid-actions{display:flex;gap:7px;flex-wrap:wrap;margin-top:10px}",
".ci-hybrid-actions button,.ci-hybrid-btn{border:1px solid var(--line);border-radius:12px;padding:9px 12px;background:var(--card2);color:var(--ink);font:inherit;font-size:12px;font-weight:600;cursor:pointer}",
".ci-hybrid-btn.primary{background:linear-gradient(120deg,#35c7d8,#6964e9);border:0;color:white}",
".ci-hybrid-form{display:grid;gap:9px}.ci-hybrid-form input,.ci-hybrid-form textarea,.ci-hybrid-form select{width:100%;min-width:0;border:1px solid var(--line);border-radius:12px;padding:11px;background:var(--bg);color:var(--ink);font:inherit}",
".ci-hybrid-form textarea{min-height:72px;resize:vertical}",
".ci-hybrid-feed-media{width:100%;max-height:520px;object-fit:contain;background:#080a10;border-radius:14px;margin-top:9px}",
".ci-hybrid-post-head{display:flex;align-items:center;gap:9px}.ci-hybrid-post-head .ci-avatar{flex:0 0 40px;width:40px;height:40px}",
".ci-hybrid-stats{display:flex;gap:18px;flex-wrap:wrap;margin:13px 0;font-size:12px;color:var(--mut)}",
".ci-hybrid-chat{display:flex;flex-direction:column;gap:10px;min-height:50vh;padding:12px 0 20px}",
".ci-hybrid-chat .ci-hybrid-bubble{max-width:min(82%,620px);padding:11px 14px;border-radius:21px 21px 21px 6px;align-self:flex-start;background:linear-gradient(140deg,#293344,#253149);color:#f4f6ff;overflow-wrap:anywhere;box-shadow:0 4px 14px #0002}",
".ci-hybrid-chat .ci-hybrid-bubble.me{align-self:flex-end;border-radius:21px 21px 6px 21px;background:linear-gradient(135deg,#316bda,#6252c9);color:#fff}",
".ci-hybrid-chat .ci-hybrid-bubble small{display:block;font-size:10px;margin-top:5px;opacity:.72}",
".ci-hybrid-chat .ci-hybrid-composer{position:sticky;bottom:0;display:flex;gap:7px;padding:9px 0 max(10px,env(safe-area-inset-bottom));background:var(--bg)}",
".ci-hybrid-chat .ci-hybrid-composer input{min-width:0;flex:1;padding:12px;border-radius:22px;border:1px solid var(--line);background:var(--card);color:var(--ink)}",
".ci-chat-page .chat .b{max-width:82%;padding:11px 14px;border-radius:21px 21px 21px 6px;background:linear-gradient(140deg,#293344,#253149);color:#f4f6ff;box-shadow:0 4px 14px #0002}",
".ci-chat-page .chat .b:not(.me){align-self:flex-start;margin-right:auto}.ci-chat-page .chat .b.me{align-self:flex-end;margin-left:auto;border-radius:21px 21px 6px 21px;background:linear-gradient(135deg,#316bda,#6252c9);color:#fff}",
".ci-chat-page .chat .b small{color:inherit;opacity:.72}",
".ci-call-overlay{position:fixed;inset:0;z-index:30000;background:#080b14ef;display:none;align-items:center;justify-content:center;padding:16px}",
".ci-call-overlay.open{display:flex}.ci-call-card{width:min(680px,100%);background:#171d2d;color:#fff;border:1px solid #ffffff22;border-radius:24px;padding:17px}",
".ci-call-videos{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin:12px 0}",
".ci-call-videos video{width:100%;max-height:260px;aspect-ratio:4/3;object-fit:cover;background:#090c14;border-radius:15px}",
".ci-call-actions{display:flex;justify-content:center;gap:9px;flex-wrap:wrap}.ci-call-actions button{border:0;border-radius:18px;padding:12px 17px;font-weight:700;cursor:pointer;background:#4655a7;color:#fff}.ci-call-actions .hang{background:#bd354c}",
".ci-home-feed{margin:14px 0;display:grid;gap:10px}",
".ci-feed-more{width:100%;margin:10px 0;grid-column:1/-1}",
"@media(max-width:600px){.ci-hybrid-tabs{margin:0 -3px}.ci-call-videos{grid-template-columns:1fr}.ci-call-videos video{max-height:190px}}"
].join("\n");
const style=document.createElement("style");style.id="chatink-hybrid-style";style.textContent=css+"\n.ci-studio-media{width:100%;display:grid;gap:4px;text-align:left;padding:8px;border:1px solid var(--line);border-radius:10px;background:var(--card2);color:var(--ink)}.ci-studio-media small{color:var(--mut)}.ci-studio-media.active,.ci-studio-timeline-clip.active{outline:2px solid #5c7cfa}.ci-studio-timeline-clip{max-width:190px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border:1px solid var(--line);border-radius:8px;padding:6px;background:var(--card);color:var(--ink)}.ci-studio-overlay{position:absolute;z-index:2;left:5%;right:5%;bottom:7%;padding:10px;text-align:center;color:#fff;font-weight:800;text-shadow:0 2px 8px #000;background:#0005;border-radius:10px;pointer-events:none}.studio-canvas{position:relative}.ci-map-marker{width:30px;height:30px;border:0;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#6557d9;color:#fff;font-size:17px;box-shadow:0 2px 8px #0005}.ci-map-marker::first-letter{transform:rotate(45deg)}.ci-app-author{border:0;background:none;color:var(--ink);font-weight:700;padding:0}.ci-app-caption{white-space:pre-wrap;overflow-wrap:anywhere}";document.head.appendChild(style);
async function api(path,options={}){const authToken=await accessToken();if(!authToken)throw new Error("Connecte-toi avec ton compte CRYPT depuis la rubrique Messages.");const response=await fetch(API+path,{...options,headers:{...headers(authToken),...(options.headers||{})},cache:"no-store"});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.detail||"Action Chat Ink impossible.");return data}
const json=(method,body)=>({method,body:JSON.stringify(body)});
function status(message){const el=$("ciStatus")||$("hiGroupStatus");if(el)el.textContent=message||"";else if(message)console.warn(message)}
function avatar(url,name){return url?'<span class="ci-avatar"><img src="'+esc(url)+'" alt=""></span>':'<span class="ci-avatar">'+esc((name||"?").slice(0,1).toUpperCase())+'</span>'}
function mountTabs(){const page=document.querySelector(".ci-messages-page");if(!page||page.querySelector(".ci-hybrid-tabs")||!token())return;const toolbar=page.querySelector(".ci-toolbar");if(!toolbar)return;const nav=document.createElement("nav");nav.className="ci-hybrid-tabs";nav.setAttribute("aria-label","Espaces Chat Ink");nav.innerHTML=[["messages","Messages"],["contacts","Contacts"],["groups","Groupes"],["feed","Publications"],["communities","Communautés"]].map(x=>'<button type="button" data-hi-tab="'+x[0]+'">'+x[1]+'</button>').join("");const panel=document.createElement("section");panel.className="ci-hybrid-panel";panel.id="hiPanel";panel.hidden=true;toolbar.insertAdjacentElement("afterend",nav);nav.insertAdjacentElement("afterend",panel);activateTab("messages")}
function activateTab(tab){activeTab=tab;const page=document.querySelector(".ci-messages-page");if(!page)return;page.querySelectorAll(".ci-hybrid-tabs [data-hi-tab]").forEach(b=>b.classList.toggle("active",b.dataset.hiTab===tab));["ciSearch","ciSearchResults","ciConversations","ciStatus"].forEach(id=>{const e=$(id);if(e)e.hidden=tab!=="messages"});const title=page.querySelector(".ci-section-title");if(title)title.hidden=tab!=="messages";const panel=$("hiPanel");if(!panel)return;panel.hidden=tab==="messages";if(tab==="messages"){panel.innerHTML="";return}if(tab==="contacts")renderContacts();if(tab==="groups")renderGroups();if(tab==="feed")renderFeed();if(tab==="communities")renderCommunities()}
async function renderContacts(){const p=$("hiPanel");if(!p)return;p.innerHTML='<div class="ci-hybrid-card"><h3>Mes contacts</h3><p class="ci-hybrid-muted">Retrouve les personnes avec lesquelles tu échanges.</p><div class="ci-hybrid-form"><input id="hiContactSearch" placeholder="Rechercher un membre"><div id="hiContactMatches"></div></div></div><div class="ci-hybrid-grid" id="hiContactsList"><div class="ci-empty">Chargement…</div></div>';$("hiContactSearch").addEventListener("input",()=>{clearTimeout(window.__hiContactTimer);window.__hiContactTimer=setTimeout(()=>searchContact($("hiContactSearch").value.trim()),250)});try{const d=await api("/api/chatink/contacts"),host=$("hiContactsList");if(!host)return;host.innerHTML="";for(const u of d.contacts||[]){const c=document.createElement("article");c.className="ci-hybrid-card";c.innerHTML='<div class="ci-hybrid-row">'+avatar(u.avatar_url,u.display_name)+'<div><b>'+esc(u.display_name||u.username)+'</b><div class="ci-hybrid-muted">@'+esc(u.username)+'</div></div></div><div class="ci-hybrid-actions"><button data-hi-dm="'+esc(u.username)+'">Message</button><button data-hi-remove-contact="'+esc(u.username)+'">Retirer</button></div>';host.appendChild(c)}if(!host.children.length)host.innerHTML='<div class="ci-empty">Tu n’as pas encore de contacts. Recherche un membre ci-dessus.</div>'}catch(e){const h=$("hiContactsList");if(h)h.textContent=e.message}}
async function searchContact(q){const host=$("hiContactMatches");if(!host)return;host.innerHTML="";if(q.length<2)return;try{const d=await api("/api/chatink/users?q="+encodeURIComponent(q));for(const u of d.users||[]){const b=document.createElement("button");b.className="ci-result";b.style.width="100%";b.innerHTML=avatar(u.avatar_url,u.display_name)+'<span><b>'+esc(u.display_name||u.username)+'</b><small>@'+esc(u.username)+'</small></span><span class="ci-hybrid-muted">Ajouter</span>';b.dataset.hiAddContact=u.username;host.appendChild(b)}if(!host.children.length)host.textContent="Aucun membre trouvé."}catch(e){host.textContent=e.message}}
async function renderGroups(){const p=$("hiPanel");if(!p)return;p.innerHTML='<div class="ci-hybrid-card"><h3>Créer un groupe</h3><form id="hiGroupForm" class="ci-hybrid-form"><input name="name" required maxlength="80" placeholder="Nom du groupe"><textarea name="description" maxlength="500" placeholder="Description du groupe"></textarea><input name="usernames" required placeholder="Noms d’utilisateur séparés par des virgules"><button class="ci-hybrid-btn primary">Créer le groupe</button></form><div class="ci-hybrid-muted">Ajoute au moins une autre personne avec son nom d’utilisateur.</div></div><h3 class="ci-section-title">Mes groupes</h3><div id="hiGroupsList" class="ci-hybrid-grid"><div class="ci-empty">Chargement…</div></div>';$("hiGroupForm").addEventListener("submit",createGroup);try{const d=await api("/api/chatink/groups"),host=$("hiGroupsList");host.innerHTML="";for(const g of d.groups||[]){const b=document.createElement("button");b.className="ci-result";b.innerHTML='<span class="ci-avatar">✦</span><span><b>'+esc(g.group_name||"Groupe")+'</b><small>'+(g.participants||[]).length+' membres · '+esc(g.last_message||"Groupe")+'</small></span>';b.dataset.hiOpenGroup=g.id;b.dataset.hiGroupName=g.group_name||"Groupe";host.appendChild(b)}if(!host.children.length)host.innerHTML='<div class="ci-empty">Aucun groupe. Crée le premier.</div>'}catch(e){$("hiGroupsList").textContent=e.message}}
async function createGroup(event){event.preventDefault();const f=new FormData(event.currentTarget),usernames=String(f.get("usernames")||"").split(",").map(x=>x.trim().replace(/^@/,"")).filter(Boolean);try{const d=await api("/api/chatink/groups",json("POST",{name:String(f.get("name")||"").trim(),description:String(f.get("description")||"").trim(),usernames}));status("Groupe créé.");await openGroup(d.conversation_id,d.name)}catch(e){status(e.message)}}
function groupMarkup(id,name){const root=$("v");if(!root)return;root.innerHTML='<div class="wrap ci-page ci-chat-page ci-hybrid-group-chat" data-hi-group-id="'+esc(id)+'"><div class="r" style="margin:6px 0 14px;align-items:center"><button class="ic" data-hi-back-groups>‹</button><div style="flex:1"><b>'+esc(name)+'</b><div class="ci-hybrid-muted">Groupe · messages reçus à gauche, envoyés à droite</div></div></div><div class="ci-hybrid-chat" id="hiGroupMessages"><div class="ci-empty">Chargement…</div></div><div id="hiGroupStatus" class="ci-status"></div><div class="ci-hybrid-composer"><button class="ci-attach-button" data-hi-group-attach>＋</button><input id="hiGroupText" placeholder="Écris un message…"><button class="go" id="hiGroupSend">↑</button><input id="hiGroupFile" type="file" multiple hidden></div></div>'}
async function openGroup(id,name){activeGroup=id;groupMarkup(id,name);await loadGroupMessages();if(groupPoll)clearInterval(groupPoll);groupPoll=setInterval(()=>{if(document.querySelector(".ci-hybrid-group-chat"))loadGroupMessages().catch(()=>{})},4500)}
async function loadGroupMessages(){const host=$("hiGroupMessages");if(!host||!activeGroup)return;const d=await api("/api/chatink/conversations/"+activeGroup+"/messages?limit=100");host.innerHTML="";for(const m of d.messages||[]){const box=document.createElement("div");box.className="ci-hybrid-bubble"+(m.sender_uid===me?.uid?" me":"");if(m.text){const t=document.createElement("div");t.textContent=m.text;box.appendChild(t)}for(const f of m.attachments||[]){if(f.deleted){const x=document.createElement("small");x.textContent="Fichier reçu et supprimé du stockage.";box.appendChild(x)}else if(f.download_url){const b=document.createElement("button");b.className="ci-hybrid-btn";b.textContent="Recevoir "+f.filename;b.addEventListener("click",()=>downloadGroupFile(m.id,f,b));box.appendChild(b)}}const small=document.createElement("small");small.textContent=(m.sender_name||"Membre")+" · "+new Date(m.created_at).toLocaleTimeString();box.appendChild(small);host.appendChild(box)}if(!host.children.length)host.innerHTML='<div class="ci-empty">Aucun message pour l’instant.</div>';host.scrollTop=host.scrollHeight}
async function uploadTemp(file){const d=await api("/api/chatink/attachments/upload-session",json("POST",{conversation_id:activeGroup,filename:file.name,content_type:file.type||"application/octet-stream",size:file.size}));const chunk=8*1024*1024;let offset=0;while(offset<file.size){const end=Math.min(file.size,offset+chunk)-1,res=await fetch(d.upload_url,{method:"PUT",headers:{"Content-Range":"bytes "+offset+"-"+end+"/"+file.size,"Content-Type":file.type||"application/octet-stream"},body:file.slice(offset,end+1)});if(res.status===308){const range=res.headers.get("Range");offset=range?Number(range.split("-").pop())+1:end+1}else if(res.ok)offset=end+1;else throw new Error("Échec du transfert "+res.status)}return d.attachment_id}
async function sendGroup(){if(!activeGroup)return;const input=$("hiGroupText"),files=Array.from($("hiGroupFile")?.files||[]),text=input?.value.trim()||"";if(!text&&!files.length)return;const button=$("hiGroupSend");button.disabled=true;try{const attachments=[];for(const f of files)attachments.push(await uploadTemp(f));await api("/api/chatink/conversations/"+activeGroup+"/messages",json("POST",{text,attachments}));input.value="";$("hiGroupFile").value="";$("hiGroupStatus").textContent="Message envoyé";await loadGroupMessages()}catch(e){$("hiGroupStatus").textContent=e.message}finally{button.disabled=false}}
async function downloadGroupFile(messageId,file,button){button.disabled=true;try{const r=await fetch(file.download_url);if(!r.ok)throw new Error("Téléchargement impossible.");const blob=await r.blob(),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=file.filename||"fichier";a.click();URL.revokeObjectURL(url);await api("/api/chatink/conversations/"+activeGroup+"/messages/"+messageId+"/delivered",{method:"POST"});await loadGroupMessages()}catch(e){button.disabled=false;button.textContent=e.message}}
function renderCommunities(){const p=$("hiPanel");if(!p)return;p.innerHTML='<div class="ci-hybrid-card"><h3>Créer une communauté</h3><form id="hiCommunityForm" class="ci-hybrid-form"><input name="name" required minlength="3" maxlength="80" placeholder="Nom de la communauté"><textarea name="description" placeholder="De quoi parle cette communauté ?"></textarea><select name="visibility"><option value="public">Publique</option><option value="private">Privée (sur invitation)</option></select><button class="ci-hybrid-btn primary">Créer</button></form></div><h3 class="ci-section-title">Découvrir les communautés</h3><div id="hiCommunityList" class="ci-hybrid-grid"><div class="ci-empty">Chargement…</div></div>';$("hiCommunityForm").addEventListener("submit",async e=>{e.preventDefault();const f=new FormData(e.currentTarget);try{await api("/api/chatink/communities",json("POST",{name:f.get("name"),description:f.get("description"),visibility:f.get("visibility")}));renderCommunities()}catch(x){status(x.message)}});api("/api/chatink/communities").then(d=>{const host=$("hiCommunityList");if(!host)return;host.innerHTML="";for(const c of d.communities||[]){const card=document.createElement("article");card.className="ci-hybrid-card";card.innerHTML='<b>'+esc(c.name)+'</b><p class="ci-hybrid-muted">'+esc(c.description||"Communauté Chat Ink")+'</p><div class="ci-hybrid-muted">'+c.member_count+' membres · '+(c.visibility==="private"?"Privée":"Publique")+'</div><div class="ci-hybrid-actions">'+'<button data-hi-open-community="'+esc(c.id)+'" data-hi-community-name="'+esc(c.name)+'">Ouvrir</button>'+(c.is_member?'<button disabled>Déjà membre</button>':'<button data-hi-join-community="'+esc(c.id)+'">Rejoindre</button>')+'</div>';host.appendChild(card)}if(!host.children.length)host.innerHTML='<div class="ci-empty">Aucune communauté pour le moment.</div>'}).catch(e=>{const h=$("hiCommunityList");if(h)h.textContent=e.message})}

async function openCommunity(id,name){
 const p=$("hiPanel");if(!p)return;
 const list=await api("/api/chatink/communities");
 const community=(list.communities||[]).find(x=>x.id===id);
 const isMember=!!community?.is_member;
 p.innerHTML='<div class="ci-hybrid-row" style="margin-bottom:12px"><button class="ci-hybrid-btn" data-hi-back-community>← Communautés</button><div><b>'+esc(name)+'</b><div class="ci-hybrid-muted">'+(community?.member_count||0)+' membres</div></div></div>'+
 (isMember?'<div class="ci-hybrid-card"><h3>Publier dans cette communauté</h3><form id="hiCommunityPost" class="ci-hybrid-form"><textarea name="caption" maxlength="2200" placeholder="Partage une idée, une question ou une actualité…"></textarea><input name="media" type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime" multiple><button class="ci-hybrid-btn primary">Publier</button></form></div>':'<div class="ci-hybrid-card"><p class="ci-hybrid-muted">Rejoins cette communauté pour publier et participer.</p><button class="ci-hybrid-btn primary" data-hi-join-community="'+esc(id)+'">Rejoindre</button></div>')+
 '<h3 class="ci-section-title">Publications</h3><div id="hiCommunityPosts" class="ci-hybrid-grid"><div class="ci-empty">Chargement…</div></div>';
 const form=$("hiCommunityPost");
 if(form)form.addEventListener("submit",async event=>{
  event.preventDefault();const data=new FormData(form),caption=String(data.get("caption")||"").trim(),files=Array.from(data.getAll("media")).filter(f=>f instanceof File&&f.size),button=form.querySelector("button");
  if(!caption&&!files.length){status("Écris un message ou ajoute une photo/vidéo.");return}
  button.disabled=true;
  try{const paths=[];for(const file of files)paths.push(await uploadPostMedia(file));await api("/api/chatink/posts",json("POST",{caption,media_paths:paths,visibility:"public",community_id:id}));await openCommunity(id,name);status("Publication ajoutée à la communauté.")}
  catch(e){status(e.message)}finally{button.disabled=false}
 });
 try{
  const posts=await api("/api/chatink/communities/"+id+"/posts"),host=$("hiCommunityPosts");if(!host)return;host.innerHTML="";
  for(const post of posts.posts||[]){
   const card=document.createElement("article");card.className="ci-hybrid-card";
   const head=document.createElement("div");head.className="ci-hybrid-post-head";head.innerHTML=avatar(post.author?.avatar_url,post.author?.display_name)+'<div><b>'+esc(post.author?.display_name||post.author?.username||"Membre")+'</b><div class="ci-hybrid-muted">@'+esc(post.author?.username||"")+'</div></div>';card.appendChild(head);
   if(post.content_rating==="sensitive"&&appCurrentSettings().flt==="std"){const warning=document.createElement("p");warning.className="ci-hybrid-muted";warning.textContent="Contenu signalé comme sensible";card.appendChild(warning)}
   if(post.caption){const caption=document.createElement("p");caption.textContent=post.caption;card.appendChild(caption)}
   for(const media of post.media||[]){if(!media.url)continue;const item=document.createElement(media.content_type?.startsWith("video/")?"video":"img");item.src=media.url;item.className="ci-hybrid-feed-media";if(item.tagName==="VIDEO")item.controls=true;card.appendChild(item)}
   const actions=document.createElement("div");actions.className="ci-hybrid-actions";actions.innerHTML='<button data-hi-like="'+esc(post.id)+'">'+(post.liked_by_me?"♥ ":"♡ ")+post.likes_count+'</button><button data-hi-comments="'+esc(post.id)+'">Commentaires · '+post.comments_count+'</button>';card.appendChild(actions);host.appendChild(card);
  }
  if(!host.children.length)host.innerHTML='<div class="ci-empty">Aucune publication pour le moment.</div>';
 }catch(e){const host=$("hiCommunityPosts");if(host)host.textContent=e.message}
}
async function showRelations(username,kind){
 const page=document.querySelector(".ci-profile-page"),panel=page?.querySelector(".ci-panel");if(!panel)return;
 const current=panel.querySelector(".ci-hybrid-relations");if(current?.dataset.kind===kind){current.remove();return}
 current?.remove();const section=document.createElement("section");section.className="ci-hybrid-relations ci-hybrid-card";section.dataset.kind=kind;section.innerHTML='<h3>'+(kind==="followers"?"Abonnés":"Abonnements")+'</h3><div class="ci-hybrid-grid"><div class="ci-empty">Chargement…</div></div>';
 const stats=panel.querySelector(".ci-hybrid-stats");(stats||panel).insertAdjacentElement("afterend",section);
 try{const data=await api("/api/chatink/users/"+encodeURIComponent(username)+"/"+kind),host=section.querySelector(".ci-hybrid-grid");host.innerHTML="";
  for(const user of data.users||[]){const b=document.createElement("button");b.className="ci-result";b.style.width="100%";b.innerHTML=avatar(user.avatar_url,user.display_name)+'<span><b>'+esc(user.display_name||user.username)+'</b><small>@'+esc(user.username)+'</small></span><span class="ci-hybrid-muted">Voir le profil</span>';b.dataset.ciUser=user.username;host.appendChild(b)}
  if(!host.children.length)host.innerHTML='<div class="ci-empty">Cette liste est vide.</div>';
 }catch(e){section.querySelector(".ci-hybrid-grid").textContent=e.message}
}
async function renderFeed(){const p=$("hiPanel");if(!p)return;p.innerHTML='<div class="ci-hybrid-card"><h3>Partager une publication</h3><form id="hiPostForm" class="ci-hybrid-form"><textarea name="caption" maxlength="2200" placeholder="Qu’as-tu envie de partager ?"></textarea><input name="media" type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime" multiple><select name="visibility"><option value="public">Public</option><option value="followers">Mes abonnés</option></select><select name="category"><option value="all">Tout</option><option value="learning">Apprendre</option><option value="laugh">Rire</option><option value="inspiration">S’inspirer</option><option value="relax">Se calmer</option></select><label class="ci-hybrid-muted">Avertissement de contenu <select name="content_rating"><option value="normal">Contenu standard</option><option value="sensitive">Contenu sensible (masqué selon les paramètres)</option></select></label><button class="ci-hybrid-btn primary">Publier</button></form><div class="ci-hybrid-muted">Les médias sont téléversés directement vers Firebase Storage, pas conservés sur le serveur Llink.</div></div><h3 class="ci-section-title">Fil d’actualité</h3><div id="hiFeedList" class="ci-hybrid-grid"><div class="ci-empty">Chargement…</div></div>';$("hiPostForm").addEventListener("submit",createPost);await loadFeed()}
async function uploadPostMedia(file){const d=await api("/api/chatink/posts/media-upload-session",json("POST",{filename:file.name,content_type:file.type,size:file.size}));const r=await fetch(d.upload_url,{method:"PUT",headers:{"Content-Range":"bytes 0-"+(file.size-1)+"/"+file.size,"Content-Type":file.type||"application/octet-stream"},body:file});if(!r.ok)throw new Error("Téléversement impossible ("+r.status+").");return d.storage_path}
async function createPost(event){event.preventDefault();const f=new FormData(event.currentTarget),files=Array.from(f.getAll("media")).filter(x=>x instanceof File&&x.size);if(!files.length&&!String(f.get("caption")||"").trim())return;const submit=event.currentTarget.querySelector("button");submit.disabled=true;try{const paths=[];for(const file of files)paths.push(await uploadPostMedia(file));await api("/api/chatink/posts",json("POST",{caption:String(f.get("caption")||""),media_paths:paths,visibility:f.get("visibility"),category:f.get("category")||"all",content_rating:f.get("content_rating")||"normal"}));event.currentTarget.reset();await loadFeed();status("Publication partagée.")}catch(e){status(e.message)}finally{submit.disabled=false}}
async function loadFeed(){const host=$("hiFeedList");if(!host)return;try{const d=await api("/api/chatink/posts/feed");host.innerHTML="";for(const post of d.posts||[]){const card=document.createElement("article");card.className="ci-hybrid-card";const head=document.createElement("div");head.className="ci-hybrid-post-head";head.innerHTML=avatar(post.author?.avatar_url,post.author?.display_name)+'<div><b>'+esc(post.author?.display_name||post.author?.username||"Membre")+'</b><div class="ci-hybrid-muted">@'+esc(post.author?.username||"")+'</div></div>';card.appendChild(head);if(post.content_rating==="sensitive"&&appCurrentSettings().flt==="std"){const warning=document.createElement("p");warning.className="ci-hybrid-muted";warning.textContent="Contenu signalé comme sensible";card.appendChild(warning)}if(post.caption){const cap=document.createElement("p");cap.textContent=post.caption;card.appendChild(cap)}for(const m of post.media||[]){if(!m.url)continue;const media=document.createElement(m.content_type?.startsWith("video/")?"video":"img");media.src=m.url;media.className="ci-hybrid-feed-media";if(media.tagName==="VIDEO"){media.controls=true;media.playsInline=true}else media.alt="Publication Chat Ink";card.appendChild(media)}const actions=document.createElement("div");actions.className="ci-hybrid-actions";actions.innerHTML='<button data-hi-like="'+esc(post.id)+'">'+(post.liked_by_me?"♥ ":"♡ ")+post.likes_count+'</button><button data-hi-comments="'+esc(post.id)+'">Commentaires · '+post.comments_count+'</button>';card.appendChild(actions);host.appendChild(card)}if(!host.children.length)host.innerHTML='<div class="ci-empty">Le fil est vide. Publie une photo ou une vidéo pour commencer.</div>'}catch(e){host.textContent=e.message}}
async function openComments(postId,button){let pane=button.parentElement.nextElementSibling;if(pane?.dataset.postComments===postId){pane.remove();return}pane=document.createElement("div");pane.className="ci-hybrid-card";pane.dataset.postComments=postId;pane.innerHTML='<div class="ci-hybrid-muted">Chargement des commentaires…</div><form class="ci-hybrid-form"><input maxlength="1200" required placeholder="Écrire un commentaire"><button class="ci-hybrid-btn primary">Commenter</button></form>';button.parentElement.insertAdjacentElement("afterend",pane);try{const d=await api("/api/chatink/posts/"+postId+"/comments"),list=document.createElement("div");list.className="ci-hybrid-grid";for(const c of d.comments||[]){const row=document.createElement("div");row.className="ci-hybrid-muted";row.textContent=(c.author?.display_name||c.author?.username||"Membre")+": "+c.text;list.appendChild(row)}pane.insertBefore(list,pane.querySelector("form"));pane.querySelector(".ci-hybrid-muted")?.remove()}catch(e){pane.firstChild.textContent=e.message}pane.querySelector("form").addEventListener("submit",async e=>{e.preventDefault();try{await api("/api/chatink/posts/"+postId+"/comments",json("POST",{text:e.currentTarget.querySelector("input").value}));await openComments(postId,button)}catch(x){status(x.message)}})}
async function augmentProfile(){const page=document.querySelector(".ci-profile-page");if(!page||page.dataset.hybridReady==="yes")return;const label=page.querySelector(".ci-profile-head .ci-muted"),username=(label?.textContent||"").trim().replace(/^@/,"");if(!username)return;page.dataset.hybridReady="yes";try{const d=await api("/api/chatink/users/"+encodeURIComponent(username)),u=d.profile,panel=page.querySelector(".ci-panel");if(!panel)return;const stats=document.createElement("div");stats.className="ci-hybrid-stats";stats.innerHTML='<span><b>'+Number(u.posts_count||0)+'</b> publications</span><button class="ci-hybrid-btn" data-hi-relations="followers" data-hi-username="'+esc(username)+'"><b>'+Number(u.followers_count||0)+'</b> abonnés</button><button class="ci-hybrid-btn" data-hi-relations="following" data-hi-username="'+esc(username)+'"><b>'+Number(u.following_count||0)+'</b> abonnements</button>';panel.appendChild(stats);if(!u.is_self){const actions=document.createElement("div");actions.className="ci-hybrid-profile-actions";actions.innerHTML='<button class="ci-hybrid-btn primary" data-hi-follow="'+esc(username)+'" data-following="'+(u.is_following?"yes":"no")+'">'+(u.is_following?"Ne plus suivre":"Suivre")+'</button><button class="ci-hybrid-btn" data-hi-add-contact="'+esc(username)+'">Ajouter aux contacts</button>';panel.appendChild(actions)}const posts=document.createElement("section");posts.className="ci-hybrid-user-posts";posts.innerHTML='<h3 class="ci-section-title">Publications de @'+esc(username)+'</h3><div class="ci-hybrid-grid" data-hi-profile-posts><div class="ci-empty">Chargement…</div></div>';panel.appendChild(posts);const pd=await api("/api/chatink/users/"+encodeURIComponent(username)+"/posts"),host=posts.querySelector("[data-hi-profile-posts]");host.innerHTML="";for(const post of pd.posts||[]){const c=document.createElement("article");c.className="ci-hybrid-card";if(post.caption){const cap=document.createElement("p");cap.textContent=post.caption;c.appendChild(cap)}for(const m of post.media||[]){if(!m.url)continue;const item=document.createElement(m.content_type?.startsWith("video/")?"video":"img");item.src=m.url;item.className="ci-hybrid-feed-media";if(item.tagName==="VIDEO")item.controls=true;c.appendChild(item)}host.appendChild(c)}if(!host.children.length)host.innerHTML='<div class="ci-empty">Aucune publication pour le moment.</div>'}catch(e){page.dataset.hybridReady="no";console.warn("Chat Ink profile",e)}}
async function refreshProfile(){const page=document.querySelector(".ci-profile-page");if(!page)return;page.dataset.hybridReady="no";page.querySelector(".ci-hybrid-stats")?.remove();page.querySelector(".ci-hybrid-profile-actions")?.remove();page.querySelector(".ci-hybrid-user-posts")?.remove();await augmentProfile()}
async function openDm(username){const d=await api("/api/chatink/conversations",json("POST",{username})),temp=document.createElement("button");temp.hidden=true;temp.dataset.ciConversation=d.conversation_id;temp.dataset.ciUsername=username;document.body.appendChild(temp);temp.click();temp.remove()}
async function followUser(button){const username=button.dataset.hiFollow,following=button.dataset.following==="yes";await api("/api/chatink/users/"+encodeURIComponent(username)+"/follow",{method:following?"DELETE":"POST"});await refreshProfile()}
async function homeFeed(){if(!document.querySelector(".top.home-head")||!token())return;const host=document.querySelector("#v .wrap");if(!host||host.querySelector(".ci-home-feed"))return;const section=document.createElement("section");section.className="ci-home-feed";section.innerHTML='<h3>Chat Ink · Publications récentes</h3><div class="ci-hybrid-muted">Les nouvelles photos et vidéos de la communauté.</div><div class="ci-hybrid-grid" id="hiHomePosts"><div class="ci-empty">Chargement…</div></div><button class="ci-hybrid-btn" data-hi-go-feed>Ouvrir toutes les publications</button>';host.appendChild(section);try{const d=await api("/api/chatink/posts/feed?limit=3"),list=$("hiHomePosts");if(!list)return;list.innerHTML="";for(const post of d.posts||[]){const c=document.createElement("article");c.className="ci-hybrid-card";c.innerHTML='<b>'+esc(post.author?.display_name||post.author?.username||"Membre")+'</b><p>'+esc(post.caption||"")+'</p>';if(post.content_rating==="sensitive"&&appCurrentSettings().flt==="std"){const warning=document.createElement("p");warning.className="ci-hybrid-muted";warning.textContent="Contenu signalé comme sensible";c.appendChild(warning)}const m=post.media?.[0];if(m?.url){const item=document.createElement(m.content_type?.startsWith("video/")?"video":"img");item.src=m.url;item.className="ci-hybrid-feed-media";if(item.tagName==="VIDEO")item.controls=true;c.appendChild(item)}list.appendChild(c)}if(!list.children.length)list.textContent="Aucune publication pour le moment."}catch(e){const l=$("hiHomePosts");if(l)l.textContent=e.message}}
function callOverlay(){if($("hiCallOverlay"))return;const el=document.createElement("div");el.className="ci-call-overlay";el.id="hiCallOverlay";el.innerHTML='<div class="ci-call-card"><div style="display:flex;align-items:center;justify-content:space-between;gap:12px"><b id="hiCallTitle">Appel Chat Ink</b><span id="hiCallStatus" class="ci-hybrid-muted" style="color:#cad5ff">Connexion…</span></div><div class="ci-call-videos"><video id="hiRemoteVideo" autoplay playsinline></video><video id="hiLocalVideo" autoplay muted playsinline></video></div><div class="ci-call-actions"><button id="hiAcceptCall">Accepter</button><button id="hiHangCall" class="hang">Terminer</button></div><div class="ci-hybrid-muted" style="margin-top:10px">La qualité dépend du réseau et des autorisations du navigateur.</div></div>';document.body.appendChild(el);el.addEventListener("click",e=>{if(e.target===el)endCall("ended").catch(()=>{})});$("hiAcceptCall").addEventListener("click",()=>acceptIncoming().catch(callError));$("hiHangCall").addEventListener("click",()=>endCall(call?.incoming?"rejected":"ended").catch(callError))}
function callError(e){if($("hiCallStatus"))$("hiCallStatus").textContent=e.message||"Appel interrompu"}
function showCall(title,incoming){callOverlay();$("hiCallTitle").textContent=title;$("hiCallStatus").textContent=incoming?"Appel entrant":"Initialisation de l’appel…";$("hiAcceptCall").hidden=!incoming;$("hiCallOverlay").classList.add("open")}
async function getPeer(){if(pc)return pc;if(!call)throw new Error("Aucun appel actif.");if(!navigator.mediaDevices?.getUserMedia)throw new Error("Microphone ou caméra non disponible.");pc=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"}]});pc.onicecandidate=e=>{if(e.candidate)sendSignal("ice-candidate",{candidate:e.candidate.toJSON()}).catch(callError)};pc.ontrack=e=>{if($("hiRemoteVideo"))$("hiRemoteVideo").srcObject=e.streams[0]};pc.onconnectionstatechange=()=>{if($("hiCallStatus"))$("hiCallStatus").textContent=pc.connectionState};localStream=await navigator.mediaDevices.getUserMedia({audio:true,video:call.mode==="video"});localStream.getTracks().forEach(t=>pc.addTrack(t,localStream));if($("hiLocalVideo")){$("hiLocalVideo").srcObject=localStream;$("hiLocalVideo").hidden=call.mode!=="video"}return pc}
async function sendSignal(kind,payload){if(call)await api("/api/chatink/calls/"+call.id+"/signals",json("POST",{kind,payload:payload||{}}))}
async function flushIce(){if(!pc||!pc.remoteDescription)return;for(const candidate of pendingIce.splice(0)){try{await pc.addIceCandidate(new RTCIceCandidate(candidate))}catch(e){console.debug("ICE candidate",e)}}}
async function processSignals(){if(!call)return;const d=await api("/api/chatink/calls/"+call.id+"/signals?after="+lastSignal);for(const s of d.signals||[]){lastSignal=Math.max(lastSignal,Number(s.created_at)||0);if(s.kind==="offer"&&call.incoming)call.offer=s.payload.sdp;else if(s.kind==="answer"&&pc&&pc.signalingState!=="stable"){await pc.setRemoteDescription(new RTCSessionDescription(s.payload.sdp));await flushIce()}else if(s.kind==="ice-candidate"&&s.payload.candidate){if(pc&&pc.remoteDescription){try{await pc.addIceCandidate(new RTCIceCandidate(s.payload.candidate))}catch(e){console.debug("ICE",e)}}else pendingIce.push(s.payload.candidate)}else if(s.kind==="ended"||s.kind==="rejected"){await endCall("ended",false);return}}}
function startSignalPolling(){if(callPoll)clearInterval(callPoll);callPoll=setInterval(()=>processSignals().catch(callError),3000)}
async function startCall(mode,conversationId){if(!conversationId)throw new Error("Conversation introuvable pour cet appel.");if(!window.RTCPeerConnection||!navigator.mediaDevices?.getUserMedia)throw new Error("Les appels nécessitent un navigateur compatible et l’autorisation du microphone.");const d=await api("/api/chatink/calls",json("POST",{conversation_id:conversationId,mode}));call={id:d.call.id,mode,incoming:false};lastSignal=0;showCall("Appel "+(mode==="video"?"vidéo":"audio"),false);const peer=await getPeer(),offer=await peer.createOffer();await peer.setLocalDescription(offer);await sendSignal("offer",{sdp:peer.localDescription.toJSON()});startSignalPolling()}
async function acceptIncoming(){if(!call?.incoming)return;const peer=await getPeer();if(!call.offer){const d=await api("/api/chatink/calls/"+call.id+"/signals?after=0"),offer=d.signals.find(s=>s.kind==="offer");if(offer)call.offer=offer.payload.sdp}if(!call.offer)throw new Error("L’offre d’appel n’est pas encore disponible.");await peer.setRemoteDescription(new RTCSessionDescription(call.offer));await flushIce();const answer=await peer.createAnswer();await peer.setLocalDescription(answer);await sendSignal("answer",{sdp:peer.localDescription.toJSON()});await api("/api/chatink/calls/"+call.id+"/state",json("POST",{state:"accepted"}));$("hiAcceptCall").hidden=true;$("hiCallStatus").textContent="Appel connecté";startSignalPolling()}
async function endCall(state="ended",send=true){const current=call;if(send&&current){try{await api("/api/chatink/calls/"+current.id+"/state",json("POST",{state}))}catch(e){console.warn(e)}}if(callPoll)clearInterval(callPoll);callPoll=null;if(pc){pc.close();pc=null}if(localStream){localStream.getTracks().forEach(t=>t.stop());localStream=null}call=null;lastSignal=0;pendingIce=[];if($("hiCallOverlay"))$("hiCallOverlay").classList.remove("open")}
async function pollIncoming(){if(!token()||call)return;try{const d=await api("/api/chatink/calls/active"),incoming=(d.calls||[]).find(c=>c.caller_uid!==me?.uid&&c.state==="ringing"&&c.id!==lastIncoming);if(!incoming)return;lastIncoming=incoming.id;call={id:incoming.id,mode:incoming.mode,incoming:true};lastSignal=0;showCall("Appel "+(incoming.mode==="video"?"vidéo entrant":"audio entrant"),true);await processSignals();startSignalPolling()}catch(e){console.debug("Incoming call",e)}}
function mountCallButtons(){const page=document.querySelector(".ci-chat-page:not(.ci-hybrid-group-chat)");if(!page||page.querySelector("[data-hi-call]"))return;const id=page.dataset.ciConversation;if(!id)return;const head=page.querySelector(".r");if(!head)return;const actions=document.createElement("div");actions.className="ci-hybrid-actions";actions.style.margin="0";actions.innerHTML='<button data-hi-call="audio" data-conversation="'+esc(id)+'" aria-label="Appel audio">☎</button><button data-hi-call="video" data-conversation="'+esc(id)+'" aria-label="Appel vidéo">▣</button>';head.appendChild(actions)}
async function pingMyPresence(){if(!token())return;try{await api("/api/chatink/presence/ping",{method:"POST"})}catch(error){console.debug("Chat Ink presence",error)}}
async function initAuth(){if(authLoaded||!token())return;authLoaded=true;try{const d=await api("/api/chatink/profile");me=d.profile;try{window.chatInkCryptAccount=JSON.parse(localStorage.getItem("chatink-crypt-account")||sessionStorage.getItem("chatink-crypt-account")||"null")||{uid:me?.uid,email:me?.email,crypt_id:me?.crypt_id,full_name:me?.display_name};}catch(_){window.chatInkCryptAccount={uid:me?.uid,email:me?.email,crypt_id:me?.crypt_id,full_name:me?.display_name};}setInterval(pollIncoming,15000);await pingMyPresence();appPresenceHandle=setInterval(pingMyPresence,45000);const aiHost=$("am");if(aiHost)aiHost.dataset.appMounted="";appMountLlink();appMountProfile().catch(()=>{});appMountFeed().catch(()=>{});appMountPlaces().catch(()=>{});appMountMap().catch(()=>{})}catch(e){authLoaded=false;console.warn("Chat Ink profile",e)}}
/* Application-wide integration: real feeds, settings, profile, and L-Link. */
let appFeedRows=[],appFeedBusy=false,appFeedKey="",appFeedTab="pour",appFeedCursor=null,appFeedHasMore=false,appFeedCategory="all",appAiHistory=[],appAiBusy=false,appAiLevel="velora",appAiMode="chat";
let appSettings=null,appSettingsBusy=false,appSelectedPlace=null,appPlaces=[],appPlaceSearchTimer=null,appMapMarkers=[],appMapReady=null,appMapPending=false;
const appCategory=["all","learning","laugh","inspiration","relax"];
function appNotify(message){const toast=$("toast");if(toast){toast.textContent=message;toast.classList.add("s");setTimeout(()=>toast.classList.remove("s"),2400)}else status(message)}
function appNeedLogin(){return '<div class="ci-hybrid-card"><b>Connexion CRYPT requise</b><p class="ci-hybrid-muted">Connecte-toi avec ton adresse e-mail ou ton identifiant INK dans la rubrique Messages pour utiliser cette fonction.</p></div>'}
function appCurrentSettings(){
 let local={};try{local=JSON.parse(localStorage.getItem("chatink-settings")||"{}")}catch(_){}
 return {...(appSettings||{}),...local};
}
function appPostHtml(post){
 const author=post.author||{},username=author.username||"",name=author.display_name||username||"Membre";
 const isSensitive=post.content_rating==="sensitive";
 const contentPrefs=appCurrentSettings();
 if(isSensitive&&contentPrefs.flt==="strict")return '<div class="ci-hybrid-card ci-hybrid-muted">Publication masquée par le filtre strict. Modifie le filtre dans Paramètres pour l’afficher.</div>';
 let html='<article class="ci-hybrid-card ci-app-post" data-app-post="'+esc(post.id)+'"><div class="ci-hybrid-post-head">'+avatar(author.avatar_url,name)+'<div style="min-width:0;flex:1"><button class="ci-app-author" data-app-profile="'+esc(username)+'">'+esc(name)+'</button><div class="ci-hybrid-muted">@'+esc(username)+'</div></div><span class="ci-hybrid-muted">'+new Date(post.created_at||Date.now()).toLocaleDateString()+'</span></div>';
 if(isSensitive&&contentPrefs.flt==="std")html+='<p class="ci-hybrid-muted">⚠ Contenu signalé comme sensible</p>';
 if(post.caption)html+='<p class="ci-app-caption">'+esc(post.caption)+'</p>';
 for(const media of post.media||[]){
  if(!media.url)continue;
  if(String(media.content_type||"").startsWith("video/"))html+='<video class="ci-hybrid-feed-media" src="'+esc(media.url)+'" controls playsinline preload="metadata"></video>';
  else html+='<img class="ci-hybrid-feed-media" src="'+esc(media.url)+'" alt="Publication de '+esc(name)+'" loading="lazy">';
 }
 if(post.place_id)html+='<div class="ci-hybrid-muted">Publication associée à un lieu</div>';
 html+='<div class="ci-hybrid-actions"><button data-app-like="'+esc(post.id)+'" data-liked="'+(post.liked_by_me?"yes":"no")+'">'+(post.liked_by_me?"♥ ":"♡ ")+'<span>'+Number(post.likes_count||0)+'</span></button><button data-app-comments="'+esc(post.id)+'">Commentaires · '+Number(post.comments_count||0)+'</button><button data-app-save="'+esc(post.id)+'" data-saved="'+(post.saved_by_me?"yes":"no")+'">'+(post.saved_by_me?"Enregistré":"Enregistrer")+'</button><button data-app-share="'+esc(post.id)+'">Partager</button></div></article>';
 return html;
}
async function appLoadFeed(category="all",limit=40,append=false){
 if(appFeedBusy)return appFeedRows;
 appFeedBusy=true;
 if(!append){appFeedRows=[];appFeedCursor=null;appFeedHasMore=false}
 try{
  const params=["limit="+limit];
  if(category&&category!=="all")params.push("category="+encodeURIComponent(category));
  const endpoint=appFeedTab==="saved"?"/api/chatink/saved":"/api/chatink/posts/feed";
  if(appFeedTab!=="saved")params.push("feed="+(appFeedTab==="abos"?"following":"for_you"));
  if(append&&appFeedCursor)params.push("cursor="+encodeURIComponent(appFeedCursor));
  const d=await api(endpoint+"?"+params.join("&"));
  const incoming=d.posts||[];
  appFeedRows=append?appFeedRows.concat(incoming):incoming;
  appFeedCursor=d.next_cursor||null;
  appFeedHasMore=!!d.has_more;
  return appFeedRows;
 }finally{appFeedBusy=false}
}
function appFeedHost(){
 const root=$("v"),isVideo=($("pageTitle")?.textContent?.trim()||"")==="Vidéos";
 return isVideo?root?.querySelector(".vlist"):root?.querySelector(".car");
}
function appRenderFeedLoadMore(host){
 host?.querySelector("[data-app-load-more]")?.remove();
 if(!host||!appFeedHasMore)return;
 const button=document.createElement("button");
 button.className="ci-hybrid-btn ci-feed-more";
 button.dataset.appLoadMore="yes";
 button.textContent="Charger plus de publications";
 host.appendChild(button);
}
async function appLoadMoreFeed(button){
 if(appFeedBusy||!appFeedHasMore)return;
 const host=appFeedHost();if(!host)return;
 const previousCount=appFeedRows.length;
 button.disabled=true;button.textContent="Chargement…";
 try{
  const all=await appLoadFeed(appFeedCategory,40,true);
  const extra=all.slice(previousCount);
  button.remove();
  if(extra.length)host.insertAdjacentHTML("beforeend",extra.map(appPostHtml).join(""));
  appRenderFeedLoadMore(host);
 }catch(error){
  button.disabled=false;button.textContent="Réessayer";
  appNotify(error.message);
 }
}
async function appMountFeed(){
 const title=$("pageTitle")?.textContent?.trim()||"";
 const isHome=!!document.querySelector(".top.home-head");
 const isVideo=title==="Vidéos";
 if(!isHome&&!isVideo)return;
 const root=$("v");if(!root)return;
 const host=isVideo?root.querySelector(".vlist"):root.querySelector(".car");
 if(!host)return;
 const selected=root.querySelector(isVideo?".choice-row button.on":".pills button.on");
 const index=selected?Number(selected.dataset.vm??selected.dataset.m??0):0;
 const category=appCategory[index]||"all";
 const key=(isHome?"home":"video")+":"+category+":"+(appFeedTab||"pour");
 if(host.dataset.appFeedKey===key)return;
 host.dataset.appFeedKey=key;
 if(!token()){host.innerHTML=appNeedLogin();return}
 host.innerHTML='<div class="ci-empty">Chargement des publications…</div>';
 try{
  appFeedCategory=category;
  const rows=await appLoadFeed(category,40,false);
  host.innerHTML=rows.length?rows.map(appPostHtml).join(""):'<div class="ci-empty">Aucune publication disponible. Publie le premier souvenir ou explore une autre catégorie.</div>';
  appRenderFeedLoadMore(host);
 }catch(error){host.innerHTML='<div class="ci-empty">'+esc(error.message)+'</div>'}
 const tabs=root.querySelector(".video-tabs");
 if(tabs){tabs.innerHTML=[["pour","Pour toi"],["abos","Suivis"],["saved","Enregistrés"]].map(([k,l])=>'<button data-app-feed-tab="'+k+'" class="'+(appFeedTab===k?"on":"")+'">'+l+'</button>').join("")}
 if(isHome){
  const grid=root.querySelector(".grid");
  if(grid){grid.innerHTML="";grid.className="ci-hybrid-grid ci-home-places";const places=appPlaces.length?appPlaces.slice(0,4):await appLoadPlaces().then(x=>x.slice(0,4)).catch(()=>[]);for(const p of places){const b=document.createElement("button");b.className="tile";b.dataset.hiPlaceOpen=p.id;b.innerHTML='<span>'+esc(p.name)+'<small>'+Number(p.memories_count||0)+' souvenirs</small></span>';grid.appendChild(b)}}
  const sec=root.querySelector(".sec");if(sec&&sec.textContent.includes("Marseille"))sec.textContent="Découvre les lieux et souvenirs partagés par la communauté.";
 }
}
async function appRefreshFeed(){appFeedKey="";const root=$("v");root?.querySelector(".car")?.removeAttribute("data-app-feed-key");root?.querySelector(".vlist")?.removeAttribute("data-app-feed-key");await appMountFeed()}
async function appHandleLike(button){
 const id=button.dataset.appLike,liked=button.dataset.liked==="yes"||button.textContent.trim().startsWith("♥");
 const result=await api("/api/chatink/posts/"+encodeURIComponent(id)+"/likes",{method:liked?"DELETE":"POST"});
 button.dataset.liked=result.liked?"yes":"no";button.innerHTML=(result.liked?"♥ ":"♡ ")+'<span>'+result.likes_count+'</span>';
}
async function appHandleSave(button){
 const id=button.dataset.appSave,saved=button.dataset.saved==="yes";
 await api("/api/chatink/posts/"+encodeURIComponent(id)+"/save",{method:saved?"DELETE":"POST"});
 button.dataset.saved=saved?"no":"yes";button.textContent=saved?"Enregistrer":"Enregistré";
 appNotify(saved?"Publication retirée des favoris":"Publication enregistrée");
}
async function appSharePost(id){
 const url=location.origin+"/chatink/#post="+encodeURIComponent(id);
 if(navigator.share){await navigator.share({title:"Chat Ink",text:"Regarde cette publication sur Chat Ink",url})}
 else if(navigator.clipboard){await navigator.clipboard.writeText(url);appNotify("Lien copié")}
 else appNotify(url);
}
function appRenderAiMessage(text,meMessage){
 const host=$("am");if(!host)return null;
 const node=document.createElement("div");node.className="b"+(meMessage?" me":"");node.textContent=text;host.appendChild(node);host.scrollTop=host.scrollHeight;return node;
}
function appHistoryKey(){return "chatink-ai-history:"+String(me?.uid||"local")}
function appMountLlink(){
 if(($("pageTitle")?.textContent||"").trim()!=="L‑Link"&&($("pageTitle")?.textContent||"").trim()!=="L-Link")return;
 const host=$("am"),head=document.querySelector(".ai-head"),composer=document.querySelector(".ai-wrap .comp");if(!host||!composer)return;
 if(!token()){
  host.innerHTML=appNeedLogin();
  if(head)head.querySelector("small")?.replaceChildren(document.createTextNode("Connecte-toi avec CRYPT pour accéder à L-Link."));
  return;
 }
 if(!host.dataset.appMounted){
  host.dataset.appMounted="yes";
  try{appAiHistory=JSON.parse(localStorage.getItem(appHistoryKey())||"[]")}catch(_){appAiHistory=[]}
  host.innerHTML="";
  for(const item of appAiHistory){appRenderAiMessage(item.text,item.role==="user")}
 }
 if(head&&!$("hiAiModel")){
  const controls=document.createElement("div");controls.className="ci-ai-controls";
  controls.innerHTML='<label>Modèle <select id="hiAiModel"><option value="velora">VELORA · Rapide</option><option value="satori">SATORI</option><option value="noetra">NOETRA</option><option value="auren">AUREN</option><option value="omnis">OMNIS</option></select></label><button id="hiAiMode" data-mode="chat">Chat</button><span id="hiAiCredits" class="ci-hybrid-muted">Compte Llink</span>';
  head.insertAdjacentElement("afterend",controls);
 }
 if(!composer.querySelector("[data-ai-ready]")){
  const note=document.createElement("div");note.dataset.aiReady="yes";note.className="ci-hybrid-muted";note.textContent="L-Link utilise ton identité CRYPT et les crédits associés à ton compte.";composer.appendChild(note);
 }
 loadAppCredits().catch(()=>{});
}
async function loadAppCredits(){
 const el=$("hiAiCredits");if(!el||!token())return;
 try{const d=await api("/api/credits/wallet");const w=d.wallet||d;const amount=w.online_available??w.online_credits??w.available??null;el.textContent=amount===null?"Compte Llink connecté":"Crédits disponibles : "+amount}
 catch(_){el.textContent="Compte Llink connecté"}
}
async function sendAppAiMessage(text){
 const message=String(text||"").trim();if(!message||appAiBusy)return;
 if(!$("am"))return;
 appAiBusy=true;
 const send=$("as");if(send)send.disabled=true;
 appRenderAiMessage(message,true);
 const pending=appRenderAiMessage("L-Link réfléchit…",false);
 try{
  const authToken=await accessToken();if(!authToken)throw new Error("Connecte-toi avec CRYPT pour utiliser L-Link.");
  const level=$("hiAiModel")?.value||appAiLevel;appAiLevel=level;
  const modelIds={velora:"gemini-3.5-flash-lite",satori:"glm-4.7-flash",noetra:"MiniMax-M3.1-Flash",auren:"deepseek-flash",omnis:"glm-5"};
  const history=appAiHistory.slice(-24).map(x=>({role:x.role==="assistant"?"assistant":"user",text:x.text}));
  const payload={message,history,model:modelIds[level]||modelIds.velora,level,effort:"normal",mode:appAiMode,source:"chatink",preferences:"Réponds en français sauf demande contraire. Tu es L-Link, l’assistant intégré à Chat Ink. Ne prétends pas avoir publié, modifié ou envoyé quelque chose sans l’avoir réellement exécuté."};
  const endpoint=appAiMode==="work"?"/api/work/agent":"/api/chat";
  const response=await fetch(API+endpoint,{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+authToken},body:JSON.stringify(payload),cache:"no-store"});
  if(!response.ok){const error=await response.json().catch(()=>({}));throw new Error(error.detail||"L-Link a refusé la requête ("+response.status+").")}
  if(!response.body)throw new Error("Le serveur n’a pas renvoyé de flux de réponse.");
  const reader=response.body.getReader(),decoder=new TextDecoder();let full="";
  if(appAiMode==="work"){
   let buffer="",finalEvent=null;const progress=[];
   const renderWork=()=>{pending.textContent=progress.slice(-8).join("\n")+(full?"\n\n"+full:"")||"L-Link Work prépare son plan…";$("am").scrollTop=$("am").scrollHeight};
   const handleWorkEvent=event=>{
    if(!event||typeof event!=="object")return;
    if(event.type==="plan"){
     const summary=String(event.summary||"");
     const steps=Array.isArray(event.steps)?event.steps:[];
     if(summary)progress.push("Plan : "+summary);
     if(steps.length)progress.push(...steps.map(step=>typeof step==="string"?step:String(step.title||step.description||step.name||"Étape prévue")));
     renderWork();return;
    }
    if(event.type==="model_start"){progress.push("Analyse · "+(event.detail||"L-Link examine la demande."));renderWork();return}
    if(event.type==="model_done"){progress.push(event.detail||"Analyse terminée.");renderWork();return}
    if(event.type==="tool_start"){progress.push("Action · "+(event.label||event.tool||"Outil"));renderWork();return}
    if(event.type==="tool_result"){progress.push((event.status==="done"?"✓ ":event.status==="blocked"?"Bloqué · ":"Terminé avec remarque · ")+(event.label||event.tool||"Action")+(event.detail?" — "+event.detail:""));renderWork();return}
    if(event.type==="document_progress"){progress.push("Document · "+(event.document?.title||event.document?.filename||"Mise à jour du document"));renderWork();return}
    if(event.type==="final"){finalEvent=event;full=String(event.answer||"");pending.textContent=full||"Tâche terminée.";if(Array.isArray(event.artifacts)&&event.artifacts.length){const list=document.createElement("div");list.className="ci-hybrid-actions";for(const artifact of event.artifacts){if(!artifact.content_base64)continue;const link=document.createElement("a");link.className="ci-hybrid-btn";link.textContent="Télécharger "+(artifact.filename||"fichier");const bytes=Uint8Array.from(atob(artifact.content_base64),c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([bytes],{type:artifact.mime_type||"application/octet-stream"}));link.href=url;link.download=artifact.filename||"llink-artifact";list.appendChild(link)}pending.appendChild(list)}return}
    if(event.type==="error"){throw new Error(event.message||"L’agent Work a rencontré une erreur.")}
   };
   while(true){
    const {value,done}=await reader.read();
    if(done)break;
    buffer+=decoder.decode(value,{stream:true});
    const frames=buffer.split("\n\n");buffer=frames.pop()||"";
    for(const frame of frames){
     const line=frame.split("\n").find(x=>x.startsWith("data:"));
     if(!line)continue;
     const raw=line.slice(5).trim();if(!raw)continue;
     try{handleWorkEvent(JSON.parse(raw))}catch(error){if(error instanceof Error&&error.message!=="Unexpected end of JSON input")throw error}
    }
   }
   buffer+=decoder.decode();
   if(buffer.trim().startsWith("data:")){
    const raw=buffer.trim().slice(5).trim();if(raw)handleWorkEvent(JSON.parse(raw));
   }
   if(!finalEvent&&!full)throw new Error("Le flux Work s’est terminé sans réponse finale.");
  }else{
   while(true){const {value,done}=await reader.read();if(done)break;full+=decoder.decode(value,{stream:true});pending.textContent=full||"…";$("am").scrollTop=$("am").scrollHeight}
   full+=decoder.decode();pending.textContent=full.trim()||"L-Link n’a renvoyé aucun texte.";
  }
  appAiHistory.push({role:"user",text:message},{role:"assistant",text:appAiMode==="work"?full:pending.textContent});
  appAiHistory=appAiHistory.slice(-48);localStorage.setItem(appHistoryKey(),JSON.stringify(appAiHistory));
  loadAppCredits().catch(()=>{});
 }catch(error){pending.textContent="Erreur : "+error.message;appNotify(error.message)}
 finally{appAiBusy=false;if(send)send.disabled=false}
}
async 
async function appLoadPlaces(){
 const d=await api("/api/chatink/places");appPlaces=d.places||[];return appPlaces;
}
function appMountPlaces(force=false){
 if(($("pageTitle")?.textContent||"").trim()!=="Lieux")return;
 const wrap=$("v")?.querySelector(".wrap");if(!wrap)return;
 if(wrap.querySelector("#hiPlacesApp")&&!force)return
 wrap.querySelectorAll(".pills,.seg,.pnl,.yr,.row3").forEach(x=>x.hidden=true);
 const hero=wrap.querySelector(".pro");
 if(hero){const title=hero.querySelector("h2");if(title)title.textContent="Mes lieux";const subtitle=hero.querySelector(".sec");if(subtitle)subtitle.textContent="Recherche, enregistre et partage tes souvenirs dans des lieux réels."}
 let section=wrap.querySelector("#hiPlacesApp");
 if(section)section.remove();
 section=document.createElement("section");section.id="hiPlacesApp";section.className="ci-hybrid-grid";
 section.innerHTML='<div class="ci-hybrid-card"><h3>Découvrir un lieu</h3><div class="ci-hybrid-form"><input id="hiPlaceSearch" placeholder="Ville, adresse ou nom d’un lieu"><div class="ci-hybrid-actions"><button class="ci-hybrid-btn primary" id="hiPlaceSearchBtn">Rechercher</button><button class="ci-hybrid-btn" data-hi-place-use-location>Autour de moi</button></div><div id="hiPlaceResults" class="ci-hybrid-grid"></div></div></div><div class="ci-hybrid-card"><div class="ci-hybrid-row"><h3 style="margin:0;flex:1">Mes lieux enregistrés</h3><button class="ci-hybrid-btn" data-hi-places-map>Voir sur la carte</button></div><div id="hiSavedPlaces" class="ci-hybrid-grid" style="margin-top:10px"><div class="ci-empty">Chargement…</div></div></div><div id="hiPlaceDetails"></div>';
 hero?.insertAdjacentElement("afterend",section);
 section.querySelector("#hiPlaceSearchBtn").addEventListener("click",()=>appSearchPlaces(section.querySelector("#hiPlaceSearch").value));
 section.querySelector("#hiPlaceSearch").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();appSearchPlaces(e.target.value)}});
 loadSavedPlacesUi().catch(error=>{const host=$("hiSavedPlaces");if(host)host.textContent=error.message});
}
async function appSearchPlaces(query){
 const host=$("hiPlaceResults");if(!host)return;
 const q=String(query||"").trim();if(q.length<2){host.textContent="Saisis au moins deux caractères.";return}
 host.innerHTML='<div class="ci-empty">Recherche des lieux…</div>';
 try{
  const response=await fetch("https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=8&q="+encodeURIComponent(q),{headers:{"Accept":"application/json","Accept-Language":"fr"}});
  if(!response.ok)throw new Error("Le service de recherche géographique est indisponible.");
  const rows=await response.json();window.__chatInkPlaceResults=rows;host.innerHTML="";
  for(let i=0;i<rows.length;i++){
   const item=rows[i],button=document.createElement("button");button.className="ci-result";button.dataset.hiPlaceResult=String(i);
   button.innerHTML='<span class="ci-avatar">⌖</span><span><b>'+esc(item.name||item.display_name?.split(",")[0]||"Lieu")+'</b><small>'+esc(item.display_name||"")+'</small></span><span class="ci-hybrid-muted">Enregistrer</span>';host.appendChild(button);
  }
  if(!host.children.length)host.innerHTML='<div class="ci-empty">Aucun lieu trouvé.</div>';
 }catch(error){host.textContent=error.message}
}
function appPlacePayload(item){
 const a=item.address||{},name=item.name||item.display_name?.split(",")[0]||"Lieu";
 const category=String(item.type||item.class||"place").slice(0,60);
 return {name,address:item.display_name||"",category,city:a.city||a.town||a.village||a.municipality||"",country:a.country||"",latitude:Number(item.lat),longitude:Number(item.lon),external_id:String(item.osm_type||"")+":"+String(item.osm_id||item.place_id||""),description:""};
}
async function appSavePlaceResult(index){
 if(!token())throw new Error("Connecte-toi avec CRYPT pour enregistrer ce lieu.");
 const item=window.__chatInkPlaceResults?.[Number(index)];if(!item)throw new Error("Ce résultat n’est plus disponible. Relance la recherche.");
 const placeData=appPlacePayload(item),d=await api("/api/chatink/places",{method:"POST",body:JSON.stringify(placeData)});
 appNotify("Lieu enregistré : "+d.place.name);await loadSavedPlacesUi();await appOpenPlace(d.place.id);await appRefreshMapMarkers();
}
async function appUseCurrentLocation(){
 const locationSetting=appCurrentSettings();
 if(locationSetting.loc==="none")throw new Error("La localisation est désactivée dans tes paramètres.");
 if(!navigator.geolocation)throw new Error("La géolocalisation n’est pas disponible sur cet appareil.");
 const host=$("hiPlaceResults");if(host)host.innerHTML='<div class="ci-empty">Demande d’autorisation de localisation…</div>';
 const position=await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:true,timeout:15000,maximumAge:60000}));
 const lat=position.coords.latitude,lon=position.coords.longitude;
 const response=await fetch("https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&lat="+lat+"&lon="+lon,{headers:{"Accept":"application/json","Accept-Language":"fr"}});
 if(!response.ok)throw new Error("Impossible de déterminer le nom de ce lieu.");
 const item=await response.json();item.lat=String(lat);item.lon=String(lon);item.osm_type=item.osm_type||"geo";item.osm_id=item.osm_id||Math.round(lat*100000)+":"+Math.round(lon*100000);
 window.__chatInkPlaceResults=[item];await appSavePlaceResult(0);
}
async function loadSavedPlacesUi(){
 const host=$("hiSavedPlaces");if(!host)return;
 if(!token()){host.innerHTML=appNeedLogin();return}
 try{const places=await appLoadPlaces();host.innerHTML="";
  for(const p of places){const card=document.createElement("article");card.className="ci-hybrid-card";
   card.innerHTML='<div class="ci-hybrid-row"><span class="ci-avatar">⌖</span><div><b>'+esc(p.name)+'</b><div class="ci-hybrid-muted">'+esc([p.city,p.country].filter(Boolean).join(", ")||p.address)+'</div><small>'+Number(p.memories_count||0)+' souvenirs</small></div><button class="ci-hybrid-btn" data-hi-place-open="'+esc(p.id)+'">Ouvrir</button></div>';
   host.appendChild(card);
  }
  if(!places.length)host.innerHTML='<div class="ci-empty">Aucun lieu enregistré. Recherche une adresse ou utilise « Autour de moi ».</div>';
 }catch(error){host.textContent=error.message}
}
async function appOpenPlace(id){
 let host=$("hiPlaceDetails");
 if(!host&&($("pageTitle")?.textContent||"").trim()==="Cartes"){
  const mapWrap=$("v")?.querySelector(".world-wrap");
  if(mapWrap){host=$("hiMapPlaceDetails");if(!host){host=document.createElement("div");host.id="hiMapPlaceDetails";host.className="map-panel";mapWrap.querySelector(".map-bottom")?.appendChild(host)}}
 }
 if(!host)return;
 const place=appPlaces.find(p=>p.id===id)|| (await appLoadPlaces()).find(p=>p.id===id);
 if(!place)throw new Error("Lieu introuvable.");appSelectedPlace=place;
 host.innerHTML='<div class="ci-hybrid-card"><div class="ci-hybrid-row"><button class="ci-hybrid-btn" data-hi-place-back>← Retour</button><div style="flex:1"><h3 style="margin:0">'+esc(place.name)+'</h3><div class="ci-hybrid-muted">'+esc(place.address||[place.city,place.country].filter(Boolean).join(", "))+'</div></div><button class="ci-hybrid-btn primary" data-hi-place-memory>Ajouter un souvenir</button></div><p class="ci-hybrid-muted">'+Number(place.memories_count||0)+' souvenirs · '+esc(place.category||"Lieu")+'</p><div class="ci-hybrid-grid" id="hiPlaceMemories"><div class="ci-empty">Chargement des souvenirs…</div></div></div>';
 try{const d=await api("/api/chatink/places/"+encodeURIComponent(id)+"/posts"),list=$("hiPlaceMemories");if(!list)return;list.innerHTML=(d.posts||[]).map(appPostHtml).join("")||'<div class="ci-empty">Aucun souvenir pour ce lieu. Ajoute le premier.</div>'}
 catch(error){const list=$("hiPlaceMemories");if(list)list.textContent=error.message}
 if(window.chatInkMap?.flyTo)window.chatInkMap.flyTo({center:[place.longitude,place.latitude],zoom:14,duration:700});
}
function appOpenMemoryComposer(){
 if(!appSelectedPlace)throw new Error("Sélectionne un lieu avant d’ajouter un souvenir.");
 const root=$("sh");if(!root)return;
 root.innerHTML='<div class="edh"><button class="ic" data-hi-memory-close>✕</button><b>Nouveau souvenir · '+esc(appSelectedPlace.name)+'</b><button class="sv" data-hi-memory-publish>Publier</button></div><div class="ci-hybrid-card" style="margin:12px"><label class="ci-fields"><span>Ton souvenir</span><textarea id="hiMemoryCaption" maxlength="2200" placeholder="Raconte ce moment dans ce lieu…"></textarea><input id="hiMemoryFiles" type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime" multiple><span class="ci-hybrid-muted">La publication textuelle fonctionne sans stockage de fichiers ; les photos/vidéos nécessitent Firebase Storage.</span><select id="hiMemoryVisibility"><option value="public">Public</option><option value="followers">Mes abonnés</option></select></label></div>';
 $("sheet").classList.add("on");
}
async function appPublishMemory(){
 const caption=$("hiMemoryCaption")?.value.trim()||"",files=Array.from($("hiMemoryFiles")?.files||[]).filter(x=>x.size);
 if(!caption&&!files.length)throw new Error("Ajoute du texte ou une photo/vidéo.");
 const paths=[];for(const file of files)paths.push(await uploadPostMedia(file));
 await api("/api/chatink/posts",{method:"POST",body:JSON.stringify({caption,media_paths:paths,visibility:$("hiMemoryVisibility")?.value||"public",place_id:appSelectedPlace.id})});
 $("sheet").classList.remove("on");appNotify("Souvenir publié dans "+appSelectedPlace.name);await loadSavedPlacesUi();await appOpenPlace(appSelectedPlace.id);await appRefreshFeed();
}
async function ensureMapLibre(){
 if(window.maplibregl)return window.maplibregl;
 if(appMapReady)return appMapReady;
 appMapReady=new Promise((resolve,reject)=>{
  let link=document.querySelector('link[data-chatink-maplibre]');
  if(!link){link=document.createElement("link");link.rel="stylesheet";link.href="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css";link.dataset.chatinkMaplibre="yes";document.head.appendChild(link)}
  const script=document.createElement("script");script.src="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js";script.onload=()=>window.maplibregl?resolve(window.maplibregl):reject(new Error("MapLibre n’a pas pu démarrer."));script.onerror=()=>reject(new Error("La bibliothèque cartographique n’a pas pu être chargée."));document.head.appendChild(script);
 });
 return appMapReady;
}
async function appRefreshMapMarkers(){
 const map=window.chatInkMap;if(!map||!window.maplibregl||!token())return;
 const places=await appLoadPlaces();
 appMapMarkers.forEach(marker=>marker.remove());appMapMarkers=[];
 const add=()=>{
  for(const place of places){
   if(!Number.isFinite(Number(place.latitude))||!Number.isFinite(Number(place.longitude)))continue;
   const el=document.createElement("button");el.type="button";el.className="ci-map-marker";el.title=place.name;el.textContent="⌖";
   const popup=new maplibregl.Popup({offset:18}).setHTML('<div style="min-width:150px"><b>'+esc(place.name)+'</b><p style="font-size:12px">'+esc(place.address||place.city||"")+'</p><button data-hi-place-open="'+esc(place.id)+'" class="ci-hybrid-btn">Voir le lieu</button></div>');
   const marker=new maplibregl.Marker({element:el,anchor:"bottom"}).setLngLat([Number(place.longitude),Number(place.latitude)]).setPopup(popup).addTo(map);
   appMapMarkers.push(marker);
  }
 };
 if(map.isStyleLoaded())add();else map.once("load",add);
}
async function appMapSearch(){
 const input=$("mapSearch"),q=input?.value?.trim();if(!q)throw new Error("Saisis un pays, une ville ou un lieu.");
 const button=$("mapSearchGo");if(button)button.disabled=true;
 try{
  const response=await fetch("https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&q="+encodeURIComponent(q),{headers:{"Accept":"application/json","Accept-Language":"fr"}});
  if(!response.ok)throw new Error("Recherche cartographique indisponible.");
  const rows=await response.json();window.__chatInkMapResults=rows;
  const host=$("hiMapSearchResults");if(host){host.innerHTML="";for(let i=0;i<rows.length;i++){const item=rows[i],b=document.createElement("button");b.className="ci-result";b.dataset.hiMapResult=String(i);b.innerHTML='<span class="ci-avatar">⌖</span><span><b>'+esc(item.name||item.display_name?.split(",")[0]||"Lieu")+'</b><small>'+esc(item.display_name||"")+'</small></span><span>Enregistrer</span>';host.appendChild(b)}if(!rows.length)host.textContent="Aucun lieu trouvé."}
  if(rows[0]&&window.chatInkMap)window.chatInkMap.flyTo({center:[Number(rows[0].lon),Number(rows[0].lat)],zoom:12,duration:900});
  appNotify(rows.length?"Résultats affichés sur la carte.":"Aucun résultat.");
 }finally{if(button)button.disabled=false}
}
async function appMapCurrentLocation(){
 const locationSetting=appCurrentSettings();
 if(locationSetting.loc==="none")throw new Error("La localisation est désactivée dans tes paramètres.");
 if(!navigator.geolocation)throw new Error("La géolocalisation n’est pas disponible.");
 const position=await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:true,timeout:15000,maximumAge:30000}));
 const center=[position.coords.longitude,position.coords.latitude];if(window.chatInkMap)window.chatInkMap.flyTo({center,zoom:14,duration:900});
}
async function appMountMap(){
 if(($("pageTitle")?.textContent||"").trim()!=="Cartes")return;
 const wrap=$("v")?.querySelector(".world-wrap");if(!wrap||wrap.dataset.appMap==="yes")return;
 wrap.dataset.appMap="yes";
 const search=wrap.querySelector(".map-search");if(search&&!$("hiMapSearchResults")){const results=document.createElement("div");results.id="hiMapSearchResults";results.className="ci-hybrid-grid";search.insertAdjacentElement("afterend",results)}
 if(search&&!wrap.querySelector("[data-hi-map-location]")){const b=document.createElement("button");b.className="ci-hybrid-btn";b.dataset.hiMapLocation="yes";b.textContent="Ma position";search.insertAdjacentElement("afterend",b)}
 try{await ensureMapLibre();if(window.chatInkMap)await appRefreshMapMarkers()}
 catch(error){const fallback=$("mapFallback");if(fallback){fallback.style.display="grid";const info=fallback.querySelector("div");if(info)info.insertAdjacentHTML("beforeend",'<p class="ci-hybrid-muted">'+esc(error.message)+'</p>')}}
}
let appMapReplay=false;
document.addEventListener("click",async event=>{
 const b=event.target.closest('.dk[data-p="map"]');
 if(!b)return;
 if(appMapReplay){appMapReplay=false;return}
 if(window.maplibregl)return;
 event.preventDefault();event.stopImmediatePropagation();appMapPending=true;
 try{await ensureMapLibre();appMapReplay=true;b.click()}catch(error){appMapPending=false;appNotify(error.message)}
},true);

/* Local-first Studio: media stay in the browser; nothing is uploaded to Llink. */
let studioClips=[],studioSelected=-1,studioUndo=[],studioRedo=[],studioText="",studioPlaying=false,studioAudioContext=null;
let studioDbPromise=null;
function studioDb(){
 if(!("indexedDB" in window))return Promise.reject(new Error("Le stockage local n’est pas disponible."));
 if(studioDbPromise)return studioDbPromise;
 studioDbPromise=new Promise((resolve,reject)=>{
  const request=indexedDB.open("chatink-studio-local",1);
  request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains("clips"))db.createObjectStore("clips",{keyPath:"id"})};
  request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error||new Error("Ouverture du stockage local impossible."));
 });
 return studioDbPromise;
}
async function studioStoreClip(clip){
 const db=await studioDb();await new Promise((resolve,reject)=>{const tx=db.transaction("clips","readwrite");tx.objectStore("clips").put({id:clip.id,uid:me?.uid||"local",name:clip.name,type:clip.type,size:clip.size,file:clip.file,start:clip.start,end:clip.end,duration:clip.duration,created:clip.created});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});
}
async function studioLoadStored(){
 try{
  const db=await studioDb();
  const rows=await new Promise((resolve,reject)=>{const tx=db.transaction("clips","readonly"),request=tx.objectStore("clips").getAll();request.onsuccess=()=>resolve(request.result||[]);request.onerror=()=>reject(request.error)});
  for(const item of rows.filter(x=>x.uid===(me?.uid||"local"))){
   if(studioClips.some(c=>c.id===item.id))continue;
   const file=item.file instanceof File?item.file:new File([item.file],item.name,{type:item.type});
   const url=URL.createObjectURL(file);studioClips.push({...item,file,url,kind:item.type.startsWith("video/")?"video":item.type.startsWith("audio/")?"audio":"image"});
  }
  studioRender();
 }catch(error){console.warn("Studio local media",error)}
}
function studioSnapshot(){
 studioUndo.push(studioClips.map(c=>({...c})));if(studioUndo.length>30)studioUndo.shift();studioRedo=[];
}
function studioFormat(seconds){
 const n=Math.max(0,Math.floor(Number(seconds)||0));return String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0");
}
function studioSelectedClip(){return studioClips[studioSelected]||null}
function studioRender(){
 const root=document.querySelector(".studio-app");if(!root)return;
 const library=$("studioMediaContent"),canvas=root.querySelector(".studio-canvas"),tracks=[...root.querySelectorAll(".timeline-track")],clip=studioSelectedClip();
 if(library){
  library.innerHTML='<div class="ci-hybrid-grid">'+studioClips.map((c,i)=>'<div class="ci-hybrid-card" style="padding:8px"><button class="ci-studio-media '+(i===studioSelected?"active":"")+'" data-studio-select="'+i+'"><b>'+esc(c.name)+'</b><small>'+esc(c.kind.toUpperCase())+' · '+studioFormat(c.end-c.start)+'</small></button><div class="ci-hybrid-actions"><button class="ci-hybrid-btn" data-studio-select="'+i+'">Aperçu</button><button class="ci-hybrid-btn" data-studio-remove="'+i+'">Retirer</button></div></div>').join("")+'</div><button class="studio-import" data-studio-action="import" style="margin-top:10px">＋ Importer des médias</button><p>Les fichiers sont stockés localement dans ce navigateur.</p>';
 }
 if(canvas){
  canvas.innerHTML="";
  if(!clip){canvas.innerHTML='<div class="studio-placeholder"><div class="studio-play">▶</div><b>Ton aperçu vidéo</b><small>Importe une photo, une vidéo ou un audio pour commencer</small></div>'}
  else if(clip.kind==="video"){
   const video=document.createElement("video");video.id="studioPreviewMedia";video.src=clip.url;video.controls=false;video.playsInline=true;video.preload="metadata";video.style.cssText="width:100%;height:100%;max-height:100%;object-fit:contain;background:#050608";video.volume=Number(root.querySelector('.studio-slider input')?.value||100)/100;video.currentTime=clip.start||0;canvas.appendChild(video);
   video.addEventListener("loadedmetadata",()=>{video.currentTime=Math.max(0,clip.start||0);studioUpdateTime(video,clip)}, {once:true});
   video.addEventListener("timeupdate",()=>studioUpdateTime(video,clip));
   video.addEventListener("ended",()=>{studioPlaying=false;studioUpdatePlayButton()});
  }else if(clip.kind==="image"){
   const image=document.createElement("img");image.src=clip.url;image.alt=clip.name;image.style.cssText="width:100%;height:100%;max-height:100%;object-fit:contain;background:#050608";canvas.appendChild(image);
   if(studioText){const label=document.createElement("div");label.className="ci-studio-overlay";label.textContent=studioText;canvas.appendChild(label)}
  }else{
   const audio=document.createElement("audio");audio.id="studioPreviewAudio";audio.src=clip.url;audio.controls=true;audio.style.width="90%";canvas.appendChild(audio);
  }
  if(clip&&studioText&&clip.kind!=="audio"&&!canvas.querySelector(".ci-studio-overlay")){const label=document.createElement("div");label.className="ci-studio-overlay";label.textContent=studioText;canvas.appendChild(label)}
 }
 const total=studioClips.reduce((sum,c)=>sum+Math.max(0,c.end-c.start),0);
 const ruler=root.querySelector(".studio-transport span");if(ruler)ruler.textContent=studioFormat(0)+" / "+studioFormat(total);
 const seek=root.querySelector('.studio-transport input[type="range"]');if(seek){seek.value="0";seek.oninput=()=>{const c=studioSelectedClip(),v=root.querySelector("#studioPreviewMedia");if(c&&v){v.currentTime=c.start+(Number(seek.value)/100)*Math.max(0,c.end-c.start)}}}
 const trackRows=tracks.map((track,i)=>track.querySelector(".timeline-empty"));
 for(let i=0;i<trackRows.length;i++){
  const row=trackRows[i];if(!row)continue;
  const list=i===0?studioClips.filter(c=>c.kind!=="audio"):i===1?studioClips.filter(c=>c.kind==="audio"):[];
  row.innerHTML=list.length?list.map(c=>'<button class="ci-studio-timeline-clip '+(studioClips[studioSelected]?.id===c.id?"active":"")+'" data-studio-select-id="'+c.id+'">'+esc(c.name)+' · '+studioFormat(c.end-c.start)+'</button>').join(""):i===2&&studioText?'<span>'+esc(studioText)+'</span>':'<span>'+["Ajouter un clip vidéo ou une image","Ajouter une piste audio","Ajouter des sous-titres"][i]+'</span>';
 }
 const title=root.querySelector(".studio-title small");if(title)title.textContent=(studioClips.length?studioClips.length+" média(s) · projet local":"Projet sans titre · sauvegarde locale");
 const time=root.querySelector("#studioTime");if(time)time.textContent="00:00 / "+studioFormat(total);
 let tools=$("hiStudioTools");if(!tools){tools=document.createElement("div");tools.id="hiStudioTools";tools.className="ci-hybrid-card";root.querySelector(".studio-inspector")?.appendChild(tools)}
 tools.innerHTML=clip?'<div class="ci-hybrid-grid"><b>'+esc(clip.name)+'</b><label class="ci-fields">Début (secondes)<input id="hiStudioStart" type="number" min="0" step="0.1" value="'+clip.start+'"></label><label class="ci-fields">Fin (secondes)<input id="hiStudioEnd" type="number" min="0.1" step="0.1" value="'+clip.end+'"></label><label class="ci-fields">Texte superposé<input id="hiStudioText" maxlength="160" value="'+esc(studioText)+'" placeholder="Ajouter un titre"></label><div class="ci-hybrid-actions"><button class="ci-hybrid-btn primary" data-studio-trim-save>Appliquer</button><button class="ci-hybrid-btn" data-studio-duration>Durée photo : 5 s</button></div></div>':'<p class="ci-hybrid-muted">Sélectionne un média pour régler son début, sa fin et son texte.</p>';
}
function studioUpdateTime(video,clip){
 const total=Math.max(0,clip.end-clip.start),elapsed=Math.max(0,Math.min(total,video.currentTime-clip.start));
 const time=$("studioTime");if(time)time.textContent=studioFormat(elapsed)+" / "+studioFormat(total);
 const seek=document.querySelector('.studio-transport input[type="range"]');if(seek&&total)seek.value=String(Math.round(elapsed/total*100));
}
function studioUpdatePlayButton(){const button=document.querySelector('[data-studio-action="play"]');if(button){button.textContent=studioPlaying?"Ⅱ":"▶";button.setAttribute("aria-label",studioPlaying?"Pause":"Lecture")}}
async function studioAddFiles(files){
 const accepted=Array.from(files||[]).filter(file=>file.type.startsWith("image/")||file.type.startsWith("video/")||file.type.startsWith("audio/"));
 if(!accepted.length)return;
 for(const file of accepted){
  if(file.size>2_000_000_000){appNotify("Fichier trop volumineux pour le montage local : "+file.name);continue}
  const kind=file.type.startsWith("video/")?"video":file.type.startsWith("audio/")?"audio":"image",url=URL.createObjectURL(file),id=crypto.randomUUID();
  let duration=5;
  if(kind!=="image")duration=await new Promise(resolve=>{
   const media=document.createElement(kind==="video"?"video":"audio");media.preload="metadata";media.src=url;
   media.onloadedmetadata=()=>resolve(Number.isFinite(media.duration)?media.duration:5);media.onerror=()=>resolve(5);
  });
  const clip={id,file,url,name:file.name,type:file.type,size:file.size,kind,start:0,end:Math.max(0.1,duration),duration:Math.max(0.1,duration),created:Date.now()};
  studioSnapshot();studioClips.push(clip);studioSelected=studioClips.length-1;
  await studioStoreClip(clip).catch(error=>{console.warn(error);appNotify("Média utilisable dans cette session, mais non sauvegardé localement.")});
 }
 studioRender();appNotify(accepted.length+" média(s) ajouté(s) au Studio.");
}
async function studioRemove(index){
 const c=studioClips[index];if(!c)return;
 studioSnapshot();studioClips.splice(index,1);if(c.url)URL.revokeObjectURL(c.url);
 try{const db=await studioDb();await new Promise(resolve=>{const tx=db.transaction("clips","readwrite");tx.objectStore("clips").delete(c.id);tx.oncomplete=resolve;tx.onerror=resolve})}catch(_){}
 studioSelected=Math.min(studioClips.length-1,Math.max(0,studioSelected));studioRender();
}
function studioUndoAction(redo=false){
 const source=redo?studioRedo:studioUndo,target=redo?studioUndo:studioRedo;if(!source.length){appNotify(redo?"Rien à rétablir.":"Rien à annuler.");return}
 target.push(studioClips.map(c=>({...c})));studioClips=source.pop();studioSelected=Math.min(studioSelected,studioClips.length-1);studioRender();
}
function studioTrimSave(){
 const clip=studioSelectedClip();if(!clip)throw new Error("Sélectionne un clip.");
 const start=Number($("hiStudioStart")?.value),end=Number($("hiStudioEnd")?.value);
 if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||end>clip.duration+0.05)throw new Error("La plage de découpage est invalide.");
 studioSnapshot();clip.start=start;clip.end=Math.min(end,clip.duration);
 studioStoreClip(clip).catch(()=>{});studioRender();
}
function studioSwitchTab(tab){
 const root=document.querySelector(".studio-app");if(!root)return;
 root.querySelectorAll("[data-stab]").forEach(b=>b.classList.toggle("on",b.dataset.stab===tab));
 const panel=$("hiStudioTools");if(!panel)return;
 if(tab==="text"||tab==="subtitles"){
  panel.innerHTML='<div class="ci-hybrid-grid"><b>'+ (tab==="text"?"Texte à afficher":"Sous-titres")+'</b><textarea id="hiStudioTextEdit" maxlength="1600" placeholder="Écris ton texte…">'+esc(studioText)+'</textarea><button class="ci-hybrid-btn primary" data-studio-text-apply>Appliquer au projet</button></div>';
 }else if(tab==="audio"){
  panel.innerHTML='<div class="ci-hybrid-grid"><b>Audio</b><p class="ci-hybrid-muted">Ajoute un fichier audio avec Importer, puis règle le volume dans l’inspecteur.</p><button class="ci-hybrid-btn" data-studio-action="import">Importer un audio</button></div>';
 }else studioRender();
}
async function studioTranscribeSelected(translate=false){
 const voicePrefs=appCurrentSettings();
 if(voicePrefs.voice!=="ok")throw new Error("Autorise le traitement de la voix dans Paramètres › Gestion de la voix avant de transcrire un audio.");
 const clip=studioSelectedClip();if(!clip)throw new Error("Sélectionne un média audio.");
 if(clip.kind!=="audio")throw new Error("Sélectionne un fichier audio.");
 const authToken=await accessToken();const form=new FormData();form.append("file",clip.file,clip.name);
 const response=await fetch(API+"/api/audio",{method:"POST",headers:{"Authorization":"Bearer "+authToken},body:form});
 const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.detail||"Transcription indisponible.");
 let textValue=String(data.text||"");
 if(translate&&textValue){
  const settings=JSON.parse(localStorage.getItem("chatink-settings")||"{}"),lang=settings.lang||"fr";
  const languages={fr:"français",en:"anglais",es:"espagnol",sw:"swahili"};
  const translation=await fetch(API+"/api/chat",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+authToken},body:JSON.stringify({message:"Traduis fidèlement ce texte en "+(languages[lang]||"français")+". Retourne uniquement la traduction.\n\n"+textValue,model:"gemini-3.5-flash-lite",level:"velora",effort:"normal",mode:"chat",source:"chatink_studio"})});
  if(!translation.ok){const error=await translation.json().catch(()=>({}));throw new Error(error.detail||"Traduction indisponible.")}
  const reader=translation.body.getReader(),decoder=new TextDecoder();let output="";
  while(true){const part=await reader.read();if(part.done)break;output+=decoder.decode(part.value,{stream:true})}output+=decoder.decode();textValue=output.trim()||textValue;
 }
 studioText=textValue;studioSwitchTab("subtitles");studioRender();
}
async function studioExport(){
 if(!studioClips.length)throw new Error("Ajoute au moins un média.");
 if(studioClips.length===1&&studioClips[0].kind==="image"&&!studioText){
  const clip=studioClips[0],image=new Image();image.src=clip.url;await image.decode();const canvas=document.createElement("canvas");canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;canvas.getContext("2d").drawImage(image,0,0);const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));studioDownload(blob,clip.name.replace(/\.[^.]+$/,"")+".png");return;
 }
 if(!window.MediaRecorder||!HTMLCanvasElement.prototype.captureStream)throw new Error("Cet appareil ne prend pas en charge l’export vidéo WebM.");
 const canvas=document.createElement("canvas"),ratio=document.querySelector(".studio-controls select")?.selectedIndex||0;
 const dimensions=[[720,1280],[1280,720],[1080,1080],[864,1080]][ratio]||[720,1280];canvas.width=dimensions[0];canvas.height=dimensions[1];
 const ctx=canvas.getContext("2d"),stream=canvas.captureStream(30),chunks=[];
 const mime=["video/webm;codecs=vp9","video/webm;codecs=vp8","video/webm"].find(x=>MediaRecorder.isTypeSupported(x));if(!mime)throw new Error("L’export WebM n’est pas pris en charge par ce navigateur.");
 const AudioContextClass=window.AudioContext||window.webkitAudioContext;
 const audioContext=AudioContextClass?new AudioContextClass():null;
 const audioDestination=audioContext?audioContext.createMediaStreamDestination():null;
 if(audioDestination)audioDestination.stream.getAudioTracks().forEach(track=>stream.addTrack(track));
 const recorder=new MediaRecorder(stream,{mimeType:mime});recorder.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data)};
 const finished=new Promise((resolve,reject)=>{recorder.onstop=()=>resolve(new Blob(chunks,{type:mime}));recorder.onerror=e=>reject(e.error||new Error("L’export vidéo a échoué."))});
 const drawText=()=>{if(studioText){ctx.save();ctx.font="bold 44px sans-serif";ctx.textAlign="center";ctx.textBaseline="bottom";ctx.lineWidth=5;ctx.strokeStyle="#000";ctx.fillStyle="#fff";ctx.strokeText(studioText,canvas.width/2,canvas.height-70,canvas.width-80);ctx.fillText(studioText,canvas.width/2,canvas.height-70,canvas.width-80);ctx.restore()}};
 const clear=()=>{ctx.fillStyle="#08090c";ctx.fillRect(0,0,canvas.width,canvas.height);drawText()};
 const drawCover=source=>{clear();const sw=source.videoWidth||source.naturalWidth,sh=source.videoHeight||source.naturalHeight;if(!sw||!sh)return;const scale=Math.min(canvas.width/sw,canvas.height/sh),w=sw*scale,h=sh*scale;ctx.drawImage(source,(canvas.width-w)/2,(canvas.height-h)/2,w,h);drawText()};
 try{
  if(audioContext)await audioContext.resume();
  recorder.start(250);
  for(const clip of studioClips){
   const duration=Math.max(0.1,clip.end-clip.start);
   if(clip.kind==="image"){
    const img=new Image();img.src=clip.url;await img.decode();const until=performance.now()+duration*1000;
    while(performance.now()<until){drawCover(img);await new Promise(resolve=>requestAnimationFrame(resolve))}
   }else if(clip.kind==="video"||clip.kind==="audio"){
    const media=document.createElement(clip.kind==="video"?"video":"audio");media.src=clip.url;media.playsInline=true;media.preload="auto";media.controls=false;
    await new Promise((resolve,reject)=>{media.onloadedmetadata=resolve;media.onerror=()=>reject(new Error("Impossible de lire "+clip.name))});
    media.currentTime=clip.start;await new Promise(resolve=>{media.onseeked=resolve;setTimeout(resolve,800)});
    if(audioContext&&audioDestination){const source=audioContext.createMediaElementSource(media);source.connect(audioDestination)}
    await media.play();
    while(media.currentTime<clip.end&&!media.ended){if(clip.kind==="video")drawCover(media);else clear();await new Promise(resolve=>requestAnimationFrame(resolve))}
    media.pause();media.remove();
   }
  }
  recorder.stop();const blob=await finished;studioDownload(blob,"chat-ink-montage.webm");appNotify("Montage exporté en WebM.");
 }catch(error){if(recorder.state!=="inactive")recorder.stop();throw error}
 finally{stream.getTracks().forEach(track=>track.stop());if(audioContext)await audioContext.close().catch(()=>{})}
}
function studioDownload(blob,name){
 if(!blob)throw new Error("Le fichier exporté est vide.");const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function appMountStudio(){
 const root=document.querySelector(".studio-app");if(!root||root.dataset.chatInkReady==="yes")return;
 root.dataset.chatInkReady="yes";
 const input=$("studioFileInput");input?.addEventListener("change",()=>studioAddFiles(input.files).catch(e=>appNotify(e.message)));
 root.querySelector('[data-studio-action="import"]')?.addEventListener("click",()=>input?.click());
 const play=root.querySelector('[data-studio-action="play"]');if(play)play.addEventListener("click",()=>{const media=$("studioPreviewMedia")||$("studioPreviewAudio");if(!media){appNotify("Sélectionne un média.");return}if(media.paused){media.play().then(()=>{studioPlaying=true;studioUpdatePlayButton()}).catch(()=>appNotify("Lecture impossible."))}else{media.pause();studioPlaying=false;studioUpdatePlayButton()}});
 studioLoadStored();studioRender();
}
window.chatInkStudioHandleAction=async(action,button,event)=>{
 if(action==="import"){$("studioFileInput")?.click();return}
 if(action==="play"){const media=$("studioPreviewMedia")||$("studioPreviewAudio");if(!media)throw new Error("Sélectionne un média.");if(media.paused){await media.play();studioPlaying=true}else{media.pause();studioPlaying=false}studioUpdatePlayButton();return}
 if(action==="export"){button.disabled=true;try{await studioExport()}finally{button.disabled=false}return}
 if(action==="undo"){studioUndoAction(false);return}if(action==="redo"){studioUndoAction(true);return}
 if(action==="trim"){studioSwitchTab("media");$("hiStudioStart")?.focus();appNotify("Modifie le début et la fin dans l’inspecteur, puis applique.");return}
 if(action==="crop"){const media=$(".studio-canvas video,.studio-canvas img");if(media)media.style.objectFit=media.style.objectFit==="cover"?"contain":"cover";return}
 if(action==="filter"){const media=$(".studio-canvas video,.studio-canvas img");if(media){const filters=["none","contrast(1.15) saturate(1.25)","grayscale(1)","sepia(.55)","brightness(1.15)"];const n=Number(media.dataset.filterIndex||0)+1;media.dataset.filterIndex=String(n%filters.length);media.style.filter=filters[n%filters.length]}return}
 if(action==="adjust"){studioSwitchTab("media");const panel=$("hiStudioTools");if(panel){panel.insertAdjacentHTML("beforeend",'<label class="ci-fields">Luminosité <input id="hiStudioBrightness" type="range" min="50" max="150" value="100"></label>');$("hiStudioBrightness").oninput=e=>{const media=$(".studio-canvas video,.studio-canvas img");if(media)media.style.filter="brightness("+e.target.value+"%)"}}return}
 if(action==="clean"){throw new Error("Le nettoyage IA du bruit audio n’est pas fourni par les services Llink actuels. Le volume et la piste peuvent toutefois être ajustés localement.")}
 if(action==="detach"){throw new Error("La séparation automatique des pistes audio nécessite un moteur de montage multipiste non disponible dans cette application.")}
 if(action==="captions"||action==="translate"){await studioTranscribeSelected(action==="translate");return}
 if(action==="scenes"||action==="cutout"){throw new Error("Cette opération nécessite un modèle spécialisé de vision/montage qui n’est pas encore disponible dans Llink.")}
 if(action==="fit"){const media=$(".studio-canvas video,.studio-canvas img");if(media)media.style.objectFit=media.style.objectFit==="contain"?"cover":"contain";return}
 if(action==="reset"){studioText="";studioRender();return}
 if(action==="zoomin"||action==="zoomout"){return}
};

let appPublishType="photo";
function appWatchPublishModal(){
 const host=$("sh");if(!host||host.dataset.publishWatch==="yes")return;
 host.dataset.publishWatch="yes";
 const observer=new MutationObserver(()=>{
  const title=host.querySelector(".edh b");
  if(title?.textContent?.trim()!=="Nouveau souvenir"||host.querySelector("#hiPublishMedia"))return;
  const target=host.querySelector(".ed")||host.querySelector(".edh")?.parentElement;
  if(!target)return;
  const wrap=document.createElement("div");wrap.className="ci-hybrid-card";wrap.style.margin="12px";
  wrap.innerHTML='<label class="ci-fields"><span>Ajouter des photos ou vidéos</span><input id="hiPublishMedia" type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime" multiple><small class="ci-hybrid-muted">Tu peux publier un texte sans joindre de média.</small></label>';
  target.insertAdjacentElement("afterend",wrap);
 });
 observer.observe(host,{childList:true,subtree:true});
}
async function appPublishFromSheet(){
 const host=$("sh"),caption=host?.querySelector("textarea")?.value.trim()||"",files=Array.from($("hiPublishMedia")?.files||[]).filter(x=>x.size);
 if(!caption&&!files.length)throw new Error("Écris ton souvenir ou ajoute une photo/vidéo.");
 const button=host?.querySelector("[data-ok]");if(button)button.disabled=true;
 try{
  const media_paths=[];for(const file of files)media_paths.push(await uploadPostMedia(file));
  const body={caption,media_paths,visibility:"public",category:"all",place_id:appSelectedPlace?.id||null};
  await api("/api/chatink/posts",{method:"POST",body:JSON.stringify(body)});
  $("sheet")?.classList.remove("on");appNotify("Publication enregistrée dans ton fil Chat Ink.");
  appFeedKey="";await appRefreshFeed();
 }finally{if(button)button.disabled=false}
}
async function appSubmitReport(targetType,targetId,reason,details=""){
 const result=await api("/api/chatink/reports",{method:"POST",body:JSON.stringify({target_type:targetType,target_id:targetId,reason,details})});
 return result;
}
async function appRequestDeletion(){
 const result=await api("/api/chatink/account/deletion-request",{method:"POST"});
 appNotify(result.message||"Demande enregistrée.");return result;
}
async function appSignOut(){
 try{await api("/api/chatink/presence/offline",{method:"POST"})}catch(_){}
 if(appPresenceHandle)clearInterval(appPresenceHandle);appPresenceHandle=null;
 for(const key of ["chatink-crypt-token","chatink-token-type","chatink-crypt-account","chatink-session-expires-at"]){localStorage.removeItem(key);sessionStorage.removeItem(key)}
 window.chatInkCryptAccount=null;
 location.reload();
}
window.chatInkSubmitReport=appSubmitReport;
window.chatInkRequestDeletion=appRequestDeletion;
window.chatInkSignOut=appSignOut;
window.chatInkRefreshSession=async()=>{await api("/api/chatink/profile");appNotify("Session CRYPT vérifiée.");return true};
let appSettingsWriteQueue=Promise.resolve();
window.addEventListener("chatink-settings-saved",event=>{
 const values=event.detail||{};
 if(!token())return;
 const allowed=["lang","country","theme","notif","priv","online","voice","loc","flt","blocked","alert"];
 const settings={};for(const key of allowed)if(values[key]!==undefined)settings[key]=values[key];
 appSettingsWriteQueue=appSettingsWriteQueue.catch(()=>{}).then(async()=>{
  const result=await api("/api/chatink/settings",{method:"PUT",body:JSON.stringify(settings)});
  appSettings=result.settings||settings;
 }).catch(error=>{
  console.warn("Chat Ink settings save",error);
  appNotify("Les paramètres n’ont pas pu être synchronisés : "+error.message);
 });
});
const appProfileAvatarUpload=async file=>{
 if(!file||!/^image\/(jpeg|png|webp)$/.test(file.type))throw new Error("Choisis une photo JPG, PNG ou WebP.");
 if(file.size>5_000_000)throw new Error("La photo de profil doit faire 5 Mo maximum.");
 const session=await api("/api/chatink/profile/avatar-upload-session",json("POST",{filename:file.name,content_type:file.type,size:file.size}));
 const response=await fetch(session.upload_url,{method:"PUT",headers:{"Content-Range":"bytes 0-"+(file.size-1)+"/"+file.size,"Content-Type":file.type},body:file});
 if(!response.ok)throw new Error("Envoi de la photo impossible ("+response.status+"). Vérifie Firebase Storage.");
 return session.storage_path;
};
function appSetProfileAvatar(url){
 const box=$("profAvatarPreview");if(!box)return;
 if(url){box.style.backgroundImage='url("'+String(url).replace(/["\\\\]/g,"")+'")';box.style.backgroundSize="cover";box.style.backgroundPosition="center";box.textContent=""}
 else{box.style.backgroundImage="";box.textContent=(me?.display_name||"").slice(0,1).toUpperCase()}
}
function appFillProfileForm(){
 if(!me)return;
 const values={profUsername:me.username||"",profName:me.display_name||"",profBio:me.bio||"",profAbout:me.about||"",profLocation:me.location||"",profWebsite:me.website||""};
 for(const [id,value] of Object.entries(values)){const field=$(id);if(field)field.value=value}
 const aliases={"Français":"fr","English":"en","Español":"es","العربية":"ar","Kiswahili":"sw"};
 const languages=(me.languages||[]).map(x=>aliases[x]||x);
 document.querySelectorAll(".ci-profile-form [data-lang]").forEach(button=>button.classList.toggle("on",languages.includes(button.dataset.lang)));
 appSetProfileAvatar(me.avatar_url);
 const stats=document.querySelectorAll(".profile-cover .stat b");
 if(stats[0])stats[0].textContent=String(me.followers_count||0);
 if(stats[1])stats[1].textContent=String(me.following_count||0);
 if(stats[2])stats[2].textContent=String(me.posts_count||0);
}
async function appUpdateProfile(){
 if(!me)throw new Error("Connecte-toi avec CRYPT.");
 const username=$("profUsername")?.value.trim().toLowerCase()||"";
 const displayName=$("profName")?.value.trim()||"";
 if(!/^[a-z0-9_.]{3,30}$/.test(username))throw new Error("Le nom d’utilisateur doit contenir 3 à 30 lettres, chiffres, points ou tirets bas.");
 if(!displayName)throw new Error("Saisis ton nom affiché.");
 const languages=[...document.querySelectorAll(".ci-profile-form [data-lang].on")].map(x=>x.dataset.lang);
 const body={username,display_name:displayName,bio:$("profBio")?.value.trim()||"",about:$("profAbout")?.value.trim()||"",location:$("profLocation")?.value.trim()||"",website:$("profWebsite")?.value.trim()||"",languages};
 const saveButton=document.querySelector("[data-profile-save]"),status=$("profStatus");
 if(saveButton)saveButton.disabled=true;
 if(status)status.textContent="Enregistrement du profil…";
 try{
  const result=await api("/api/chatink/profile",{method:"PUT",body:JSON.stringify(body)});
  me=result.profile||{...me,...body};
  const photo=$("profAvatarFile")?.files?.[0];
  if(photo){
   try{
    const path=await appProfileAvatarUpload(photo);
    const updated=await api("/api/chatink/profile",{method:"PUT",body:JSON.stringify({...body,avatar_path:path})});
    me=updated.profile||me;$("profAvatarFile").value="";
   }catch(error){appNotify("Profil enregistré, mais la photo n’a pas été modifiée : "+error.message)}
  }
  const latest=await api("/api/chatink/profile");me=latest.profile||me;
  appFillProfileForm();
  if(status)status.textContent="Profil enregistré.";
  appNotify("Ton profil a été enregistré.");
  return me;
 }finally{if(saveButton)saveButton.disabled=false}
}
async function appMountProfile(){
 if(($("pageTitle")?.textContent||"").trim()!=="Profil")return;
 const root=$("v"),cover=root?.querySelector(".profile-cover");
 if(!root||!cover)return;
 if(!token()){
  const wrap=root.querySelector(".wrap");
  if(wrap&&!wrap.querySelector(".ci-profile-login")){const card=document.createElement("div");card.className="ci-profile-login";card.innerHTML=appNeedLogin();wrap.prepend(card)}
  return;
 }
 if(cover.dataset.chatInkProfileLoaded==="yes")return;
 cover.dataset.chatInkProfileLoaded="yes";
 try{
  const result=await api("/api/chatink/profile");me=result.profile||me;
  root.querySelector(".ci-profile-login")?.remove();
  appFillProfileForm();
  const grid=$("profPosts");
  if(grid){
   const response=await api("/api/chatink/users/"+encodeURIComponent(me.username)+"/posts"),posts=response.posts||[];
   window.__chatInkProfilePosts=posts;
   grid.innerHTML=posts.map(post=>{
    const media=post.media?.find(item=>item.url);
    if(media&&String(media.content_type||"").startsWith("video/"))return '<button type="button" data-app-profile-post="'+esc(post.id)+'"><video src="'+esc(media.url)+'" muted playsinline preload="metadata"></video></button>';
    if(media)return '<button type="button" data-app-profile-post="'+esc(post.id)+'"><img src="'+esc(media.url)+'" alt="" loading="lazy"></button>';
    return '<button type="button" data-app-profile-post="'+esc(post.id)+'"><span>'+esc((post.caption||"").slice(0,90))+'</span></button>';
   }).join("")||'<div class="ci-empty">Aucune publication pour le moment.</div>';
  }
 }catch(error){cover.dataset.chatInkProfileLoaded="no";appNotify("Chargement du profil impossible : "+error.message)}
}
async function appOpenOwnProfilePost(postId){
 const post=(window.__chatInkProfilePosts||[]).find(item=>String(item.id)===String(postId));
 if(!post)throw new Error("Publication introuvable. Actualise ton profil.");
 const host=$("sh");if(!host)return;
 host.innerHTML='<div class="edh"><button class="ic" data-app-profile-close>✕</button><b>Ma publication</b><span></span></div>'+appPostHtml(post);
 $("sheet")?.classList.add("on");
}
async function appOpenPublicProfile(username){
 const profileData=await api("/api/chatink/users/"+encodeURIComponent(username)),p=profileData.profile||{};
 const postsData=await api("/api/chatink/users/"+encodeURIComponent(username)+"/posts"),posts=postsData.posts||[];
 const host=$("sh");if(!host)return;
 const avatarHtml=p.avatar_url?'<img class="ci-avatar" style="width:64px;height:64px;object-fit:cover" src="'+esc(p.avatar_url)+'" alt="">':'<span class="ci-avatar" style="width:64px;height:64px;font-size:24px">'+esc((p.display_name||p.username||"?").slice(0,1).toUpperCase())+'</span>';
 host.innerHTML='<div class="edh"><button class="ic" data-app-profile-close>✕</button><b>Profil de '+esc(p.display_name||p.username)+'</b><span></span></div><div class="ci-hybrid-card"><div class="ci-hybrid-row">'+avatarHtml+'<div><h2 style="margin:0">'+esc(p.display_name||p.username)+'</h2><div class="ci-hybrid-muted">@'+esc(p.username)+'</div><div class="ci-hybrid-muted">'+(p.is_online?"En ligne":"Hors ligne")+'</div></div></div><p>'+esc(p.bio||"")+'</p><p class="ci-hybrid-muted">'+esc(p.about||"")+'</p><p class="ci-hybrid-muted">'+esc(p.location||"")+'</p><p class="ci-hybrid-muted">'+(p.website?'<a href="'+esc(p.website)+'" target="_blank" rel="noopener">'+esc(p.website)+'</a>':"")+'</p><div class="ci-hybrid-stats"><span><b>'+Number(p.posts_count||0)+'</b> publications</span><span><b>'+Number(p.followers_count||0)+'</b> abonnés</span><span><b>'+Number(p.following_count||0)+'</b> abonnements</span></div><div class="ci-hybrid-actions">'+(p.is_self?"":'<button class="ci-hybrid-btn primary" data-hi-follow="'+esc(p.username)+'" data-following="'+(p.is_following?"yes":"no")+'">'+(p.is_following?"Ne plus suivre":"Suivre")+'</button><button class="ci-hybrid-btn" data-hi-endorse="'+esc(p.username)+'">Recommander</button><button class="ci-hybrid-btn" data-hi-add-contact="'+esc(p.username)+'">Ajouter aux contacts</button><button class="ci-hybrid-btn" data-hi-dm="'+esc(p.username)+'">Message</button>')+'</div></div><div class="ci-hybrid-grid">'+posts.map(appPostHtml).join("")+'</div>';
 $("sheet")?.classList.add("on");
}
async function appSyncSettingsToServer(){
 if(!token()||appSettingsBusy)return;
 let current={};try{current=JSON.parse(localStorage.getItem("chatink-settings")||"{}")}catch(_){}
 const allowed=["lang","country","theme","notif","priv","online","voice","loc","flt","blocked","alert"];
 const settings={};for(const k of allowed)if(current[k]!==undefined)settings[k]=current[k];
 appSettingsBusy=true;
 try{const d=await api("/api/chatink/settings",{method:"PUT",body:JSON.stringify(settings)});appSettings=d.settings||settings}
 catch(error){console.warn("Chat Ink settings sync",error);appNotify("Réglages non synchronisés : "+error.message)}
 finally{appSettingsBusy=false}
}

async function appOpenMemoriesManager(){
 const result=await api("/api/chatink/places?limit=150");
 const places=(result.places||[]).filter(place=>place.saved_by_me);
 const host=$("sh");if(!host)throw new Error("Le panneau des souvenirs est indisponible.");
 host.innerHTML='<div class="edh"><button class="ic" data-app-profile-close>✕</button><b>Mes souvenirs enregistrés</b><span></span></div><div class="ci-hybrid-grid" style="padding:12px">'+(places.length?places.map(place=>'<article class="ci-hybrid-card"><div class="ci-hybrid-row"><div style="flex:1;min-width:0"><b>'+esc(place.name)+'</b><div class="ci-hybrid-muted">'+esc(place.address||[place.city,place.country].filter(Boolean).join(", "))+'</div><small>'+Number(place.memories_count||0)+' souvenir(s)</small></div><button class="ci-hybrid-btn" data-hi-place-open="'+esc(place.id)+'">Ouvrir</button><button class="ci-hybrid-btn" data-hi-memory-remove="'+esc(place.id)+'">Retirer</button></div></article>').join(""):'<div class="ci-empty">Aucun lieu enregistré dans tes souvenirs.</div>')+'</div>';
 $("sheet")?.classList.add("on");
}
async function appRemoveSavedMemoryPlace(placeId){
 await api("/api/chatink/places/"+encodeURIComponent(placeId)+"/save",{method:"DELETE"});
 appNotify("Lieu retiré de tes souvenirs enregistrés.");
 await appOpenMemoriesManager();
}
window.chatInkManageMemories=appOpenMemoriesManager;
async function appLoadSettings(force=false){
 if(!token()||(appSettings&&!force))return;
 try{
  const result=await api("/api/chatink/settings");
  const local=JSON.parse(localStorage.getItem("chatink-settings")||"{}");
  const remote=result.settings||{};
  let merged;
  if(result.configured)merged={...local,...remote};
  else if(Object.keys(local).length){
   const allowed=["lang","country","theme","notif","priv","online","voice","loc","flt","blocked","alert"];
   const payload={};for(const key of allowed)if(local[key]!==undefined)payload[key]=local[key];
   const saved=await api("/api/chatink/settings",{method:"PUT",body:JSON.stringify(payload)});
   merged={...(saved.settings||remote),...local};
  }else merged=remote;
  appSettings=merged;
  localStorage.setItem("chatink-settings",JSON.stringify(merged));
  localStorage.setItem("chatink-theme",merged.theme||"dark");
  window.dispatchEvent(new CustomEvent("chatink-settings-loaded",{detail:merged}));
 }catch(error){console.warn("Chat Ink settings",error);appNotify("Chargement des paramètres impossible : "+error.message)}
}
function mount(){appWatchPublishModal();mountTabs();if(document.querySelector(".ci-profile-page"))augmentProfile().catch(()=>{});if(document.querySelector(".top.home-head"))homeFeed().catch(()=>{});mountCallButtons();appMountStudio();appMountPlaces().catch(()=>{});appMountMap().catch(()=>{});appMountFeed().catch(()=>{});appMountLlink();appMountProfile().catch(()=>{});if(token()){initAuth();appLoadSettings().catch(()=>{})}}
const observer=new MutationObserver(mount);const root=$("v");if(root)observer.observe(root,{childList:true,subtree:true});observer.observe(document.body,{childList:true});mount();
document.addEventListener("click",async event=>{
 if(event.target.closest("[data-ci-signout]")){event.preventDefault();event.stopImmediatePropagation();await appSignOut();return}
 const b=event.target.closest("[data-hi-tab],[data-hi-add-contact],[data-hi-remove-contact],[data-hi-dm],[data-hi-open-group],[data-hi-join-community],[data-hi-like],[data-hi-comments],[data-hi-follow],[data-hi-relations],[data-hi-open-community],[data-hi-back-community],[data-hi-call],[data-hi-back-groups],[data-hi-group-attach],[data-hi-go-feed],#hiGroupSend");if(!b)return;const d=b.dataset;try{
if(d.hiTab){event.preventDefault();event.stopImmediatePropagation();activateTab(d.hiTab);return}
if(d.hiAddContact){event.preventDefault();event.stopImmediatePropagation();await api("/api/chatink/contacts/"+encodeURIComponent(d.hiAddContact),json("POST",{note:""}));b.textContent="Ajouté aux contacts";b.disabled=true;return}
if(d.hiRemoveContact){event.preventDefault();event.stopImmediatePropagation();await api("/api/chatink/contacts/"+encodeURIComponent(d.hiRemoveContact),{method:"DELETE"});renderContacts();return}
if(d.hiDm){event.preventDefault();event.stopImmediatePropagation();await openDm(d.hiDm);return}
if(d.hiOpenGroup){event.preventDefault();event.stopImmediatePropagation();await openGroup(d.hiOpenGroup,d.hiGroupName||"Groupe");return}
if(d.hiJoinCommunity){event.preventDefault();event.stopImmediatePropagation();await api("/api/chatink/communities/"+d.hiJoinCommunity+"/join",json("POST",{}));renderCommunities();return}
if(d.hiLike){event.preventDefault();event.stopImmediatePropagation();const liked=b.textContent.trim().startsWith("♥"),result=await api("/api/chatink/posts/"+d.hiLike+"/likes",{method:liked?"DELETE":"POST"});b.textContent=(result.liked?"♥ ":"♡ ")+result.likes_count;return}
if(d.hiComments){event.preventDefault();event.stopImmediatePropagation();await openComments(d.hiComments,b);return}
if(d.hiFollow){event.preventDefault();event.stopImmediatePropagation();await followUser(b);return}
if(d.hiRelations){event.preventDefault();event.stopImmediatePropagation();await showRelations(d.hiUsername,d.hiRelations);return}
if(d.hiOpenCommunity){event.preventDefault();event.stopImmediatePropagation();await openCommunity(d.hiOpenCommunity,d.hiCommunityName||"Communauté");return}
if(b.hasAttribute("data-hi-back-community")){event.preventDefault();event.stopImmediatePropagation();renderCommunities();return}
if(d.hiCall){event.preventDefault();event.stopImmediatePropagation();await startCall(d.hiCall,d.conversation);return}
if(b.hasAttribute("data-hi-back-groups")){event.preventDefault();event.stopImmediatePropagation();if(groupPoll)clearInterval(groupPoll);groupPoll=null;activeGroup=null;document.querySelector('.ci-hybrid-tabs [data-hi-tab="groups"]')?.click();return}
if(b.hasAttribute("data-hi-group-attach")){event.preventDefault();event.stopImmediatePropagation();$("hiGroupFile")?.click();return}
if(b.id==="hiGroupSend"){event.preventDefault();event.stopImmediatePropagation();await sendGroup();return}
if(b.hasAttribute("data-hi-go-feed")){event.preventDefault();event.stopImmediatePropagation();document.querySelector('.dk[data-p="messages"]')?.click();setTimeout(()=>document.querySelector('.ci-hybrid-tabs [data-hi-tab="feed"]')?.click(),120);return}
}catch(e){status(e.message);console.warn("Chat Ink hybrid",e)}},true);

document.addEventListener("click",async event=>{
 const b=event.target.closest("#hiAiMode,[data-lang],[data-hi-endorse],[data-app-profile-post],[data-ci-user],[data-hi-map-result],[data-hi-places-map],[data-hi-memory-publish],[data-hi-memory-close],[data-studio-select],[data-studio-select-id],[data-studio-remove],[data-studio-trim-save],[data-studio-text-apply],[data-stab],[data-itab],[data-studio-asset],[data-app-feed-tab],[data-app-load-more],[data-app-like],[data-app-save],[data-app-comments],[data-app-share],[data-app-profile],[data-app-profile-post],[data-app-profile-close],[data-hi-place-open],[data-hi-place-result],[data-hi-place-use-location],[data-hi-place-memory],[data-hi-publish-file],[data-hi-place-back],[data-hi-map-location],#as,[data-q],[data-profile-save],[data-endorse],#addm,[data-ok],#mapSearchGo,[data-hi-report],[data-hi-delete-account]");
 if(!b)return;
 try{
  if(b.id==="hiAiMode"){event.preventDefault();event.stopImmediatePropagation();appAiMode=appAiMode==="work"?"chat":"work";b.dataset.mode=appAiMode;b.textContent=appAiMode==="work"?"Work · Agent":"Chat";appNotify(appAiMode==="work"?"Mode Work activé : L-Link peut exécuter des tâches autorisées.":"Mode Chat activé.");return}
  if(b.hasAttribute("data-lang")&&b.closest(".ci-profile-form")){event.preventDefault();event.stopImmediatePropagation();b.classList.toggle("on");return}
  if(b.dataset.appFeedTab){event.preventDefault();event.stopImmediatePropagation();appFeedTab=b.dataset.appFeedTab;appFeedKey="";await appRefreshFeed();return}
  if(b.hasAttribute("data-app-load-more")){event.preventDefault();event.stopImmediatePropagation();await appLoadMoreFeed(b);return}
  if(b.dataset.appLike){event.preventDefault();event.stopImmediatePropagation();await appHandleLike(b);return}
  if(b.dataset.appSave){event.preventDefault();event.stopImmediatePropagation();await appHandleSave(b);return}
  if(b.dataset.appComments){event.preventDefault();event.stopImmediatePropagation();await openComments(b.dataset.appComments,b);return}
  if(b.dataset.appShare){event.preventDefault();event.stopImmediatePropagation();await appSharePost(b.dataset.appShare);return}
  if(b.dataset.appProfile||b.dataset.ciUser){event.preventDefault();event.stopImmediatePropagation();await appOpenPublicProfile(b.dataset.appProfile||b.dataset.ciUser);return}
  if(b.dataset.appProfilePost){event.preventDefault();event.stopImmediatePropagation();await appOpenOwnProfilePost(b.dataset.appProfilePost);return}
  if(b.dataset.hiEndorse){event.preventDefault();event.stopImmediatePropagation();const result=await api("/api/chatink/users/"+encodeURIComponent(b.dataset.hiEndorse)+"/endorsements",{method:"POST"});b.textContent="Recommandé · "+result.count;b.disabled=true;return}
  if(b.hasAttribute("data-app-profile-close")){event.preventDefault();event.stopImmediatePropagation();$("sheet")?.classList.remove("on");return}
  if(b.dataset.hiPlaceOpen){event.preventDefault();event.stopImmediatePropagation();await appOpenPlace(b.dataset.hiPlaceOpen);return}
  if(b.dataset.hiPlaceResult){event.preventDefault();event.stopImmediatePropagation();if(!token())throw new Error("Connecte-toi avec CRYPT pour enregistrer ce lieu.");await appSavePlaceResult(b.dataset.hiPlaceResult);return}
  if(b.dataset.hiMapResult){event.preventDefault();event.stopImmediatePropagation();const item=window.__chatInkMapResults?.[Number(b.dataset.hiMapResult)];if(!item)throw new Error("Résultat cartographique expiré.");if(!token()){if(window.chatInkMap)window.chatInkMap.flyTo({center:[Number(item.lon),Number(item.lat)],zoom:14,duration:700});appNotify("Connecte-toi avec CRYPT pour enregistrer ce lieu.");return}window.__chatInkPlaceResults=[item];await appSavePlaceResult(0);return}
  if(b.hasAttribute("data-hi-memory-close")){event.preventDefault();event.stopImmediatePropagation();$("sheet")?.classList.remove("on");return}
  if(b.hasAttribute("data-hi-memory-publish")){event.preventDefault();event.stopImmediatePropagation();await appPublishMemory();return}
  if(b.dataset.studioSelect!==undefined){event.preventDefault();event.stopImmediatePropagation();studioSelected=Number(b.dataset.studioSelect);studioRender();return}
  if(b.dataset.studioSelectId){event.preventDefault();event.stopImmediatePropagation();studioSelected=studioClips.findIndex(c=>c.id===b.dataset.studioSelectId);studioRender();return}
  if(b.dataset.studioRemove!==undefined){event.preventDefault();event.stopImmediatePropagation();await studioRemove(Number(b.dataset.studioRemove));return}
  if(b.hasAttribute("data-studio-trim-save")){event.preventDefault();event.stopImmediatePropagation();studioTrimSave();return}
  if(b.hasAttribute("data-studio-text-apply")){event.preventDefault();event.stopImmediatePropagation();studioText=$("hiStudioTextEdit")?.value.trim()||"";studioRender();return}
  if(b.dataset.stab){event.preventDefault();event.stopImmediatePropagation();studioSwitchTab(b.dataset.stab);return}
  if(b.dataset.itab){event.preventDefault();event.stopImmediatePropagation();const root=document.querySelector(".studio-app");root?.querySelectorAll("[data-itab]").forEach(x=>x.classList.toggle("on",x===b));if(b.dataset.itab==="edit")studioSwitchTab("media");else if(b.dataset.itab==="effects")await window.chatInkStudioHandleAction("filter",b,event);else appNotify("Les transitions avancées nécessitent plusieurs clips vidéo. Ajoute d’abord plusieurs médias dans la timeline.");return}
  if(b.dataset.studioAsset){event.preventDefault();event.stopImmediatePropagation();const input=$("studioFileInput");if(input){input.accept=b.dataset.studioAsset==="video"?"video/*":b.dataset.studioAsset==="audio"?"audio/*":"image/*";input.click()}return}

  if(b.hasAttribute("data-hi-place-use-location")){event.preventDefault();event.stopImmediatePropagation();await appUseCurrentLocation();return}
  if(b.hasAttribute("data-hi-place-memory")){event.preventDefault();event.stopImmediatePropagation();appOpenMemoryComposer();return}
  if(b.hasAttribute("data-hi-publish-file")){$("hiPublishFiles")?.click();return}
  if(b.hasAttribute("data-hi-place-back")){event.preventDefault();event.stopImmediatePropagation();appSelectedPlace=null;if(($("pageTitle")?.textContent||"").trim()==="Cartes"){$("hiMapPlaceDetails")?.remove();return}appMountPlaces(true);return}
  if(b.hasAttribute("data-hi-places-map")){event.preventDefault();event.stopImmediatePropagation();document.querySelector('.dk[data-p="map"]')?.click();setTimeout(()=>{if(appSelectedPlace&&window.chatInkMap)window.chatInkMap.flyTo({center:[appSelectedPlace.longitude,appSelectedPlace.latitude],zoom:14,duration:700});},500);return}
  if(b.hasAttribute("data-hi-map-location")){event.preventDefault();event.stopImmediatePropagation();await appMapCurrentLocation();return}
  if(b.id==="as"){event.preventDefault();event.stopImmediatePropagation();const input=$("ai"),value=input?.value||"";if(value.trim()){input.value="";await sendAppAiMessage(value)}return}
  if(b.dataset.q!==undefined){event.preventDefault();event.stopImmediatePropagation();const prompts=["Résume les publications récentes et les sujets importants de ma communauté.","Aide-moi à rédiger une publication claire et intéressante.","Traduis le texte suivant en français et explique les expressions importantes : ","Quels lieux intéressants puis-je découvrir près de moi ?"];await sendAppAiMessage(prompts[Number(b.dataset.q)]||"Aide-moi avec Chat Ink.");return}
  if(b.hasAttribute("data-profile-save")){event.preventDefault();event.stopImmediatePropagation();try{await appUpdateProfile()}catch(error){appNotify(error.message)}return}

  if(b.id==="addm"){event.preventDefault();event.stopImmediatePropagation();if(!appSelectedPlace)throw new Error("Choisis d’abord un lieu enregistré.");appOpenMemoryComposer();return}
  if(b.hasAttribute("data-ok")&&document.querySelector("#sh .edh b")?.textContent?.includes("Nouveau souvenir")){event.preventDefault();event.stopImmediatePropagation();await appPublishFromSheet();return}
  if(b.id==="mapSearchGo"){event.preventDefault();event.stopImmediatePropagation();await appMapSearch();return}
  if(b.hasAttribute("data-hi-report")){event.preventDefault();event.stopImmediatePropagation();await appSubmitReport(b.dataset.targetType||"post",b.dataset.targetId||"",b.dataset.reason||"Contenu inapproprié");return}
  if(b.hasAttribute("data-hi-delete-account")){event.preventDefault();event.stopImmediatePropagation();await api("/api/chatink/account/deletion-request",{method:"POST"});appNotify("La demande de suppression sécurisée a été enregistrée.");return}
 }catch(error){appNotify(error.message);console.warn("Chat Ink application action",error)}
},true);
document.addEventListener("keydown",async event=>{
 if(event.target?.id==="ai"&&event.key==="Enter"&&!event.shiftKey){event.preventDefault();event.stopImmediatePropagation();const input=$("ai"),value=input?.value||"";if(value.trim()){input.value="";await sendAppAiMessage(value)}}
 if(event.target?.id==="mapSearch"&&event.key==="Enter"){event.preventDefault();event.stopImmediatePropagation();await appMapSearch()}
});
document.addEventListener("keydown",event=>{if(event.target?.id==="hiGroupText"&&event.key==="Enter"&&!event.shiftKey){event.preventDefault();sendGroup().catch(e=>status(e.message))}});

if("serviceWorker" in navigator)navigator.serviceWorker.register("./sw.js").catch(()=>{});
})();
