(function(){"use strict";
var cfg=window.SITE||{};document.querySelectorAll("[data-year]").forEach(function(n){n.textContent=new Date().getFullYear()});
var f=document.getElementById("contact-form");if(!f)return;var msg=document.getElementById("form-msg");
f.addEventListener("submit",function(e){e.preventDefault();msg.textContent="";
var d={name:f.name.value.trim(),email:f.email.value.trim(),phone:f.phone.value.trim(),message:f.message.value.trim()};
if(f.website.value){return}
if(!d.name||!d.email||!d.message){msg.textContent="Please fill in your name, email and message.";return}
if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)){msg.textContent="Please enter a valid email address.";return}
if(cfg.formEndpoint){var b=f.querySelector("button");b.disabled=true;
fetch(cfg.formEndpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(d)}).then(function(r){if(!r.ok)throw 0;msg.textContent="Thank you. We will be in touch shortly.";f.reset()}).catch(function(){msg.textContent="Sorry, something went wrong. Please email us directly."}).then(function(){b.disabled=false});
}else{location.href="mailto:"+encodeURIComponent(cfg.email||"")+"?subject="+encodeURIComponent("Enquiry from "+d.name)+"&body="+encodeURIComponent(d.message+"\n\n"+d.name+"\n"+d.phone+"\n"+d.email)}
});})();