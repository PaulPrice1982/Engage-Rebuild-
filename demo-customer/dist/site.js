document.querySelectorAll('[data-chat]').forEach(button=>button.addEventListener('click',()=>{
 const host=document.getElementById('detent-engage-widget');
 const launcher=(host?.shadowRoot||host)?.querySelector('button');
 const status=document.getElementById('chat-status');
 if(launcher){if(launcher.getAttribute('aria-expanded')!=='true')launcher.click();status.textContent='';}
 else{status.textContent='The assistant could not load. Please refresh the page and try again.';status.scrollIntoView({block:'center'});}
}));
