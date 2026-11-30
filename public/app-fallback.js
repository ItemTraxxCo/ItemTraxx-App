(() => {
  // r=root, c=connection, t=effective type.
  const r=document.documentElement,c=navigator.connection,t=c?.effectiveType;
  r.dataset.itemtraxxFallbackState="pending";
  window.setTimeout(()=>{if(r.dataset.itemtraxxAppMounted!=="true")r.dataset.itemtraxxFallbackState="slow"},c?.saveData||t==="slow-2g"||t==="2g"?400:3000);
})();
