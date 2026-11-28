(function(){'use strict';
function init(){
 const i18n=window.ConsiliumI18n;if(!i18n)return;
 const gate=document.getElementById('language-gate');
 const isHome=!!gate;
 const buttons=document.querySelectorAll('[data-language]');
 const choose=(lang)=>{i18n.setLanguage(lang);document.documentElement.classList.add('has-language');if(gate)gate.hidden=true;document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';};
 buttons.forEach(btn=>btn.addEventListener('click',()=>choose(btn.dataset.language)));
 if(isHome && !i18n.hasPreference()) gate.hidden=false;
 if(isHome && i18n.hasPreference()){gate.hidden=true;document.documentElement.classList.add('has-language');}
}
window.addEventListener('DOMContentLoaded',init);
})();
