(() => {
  const root=document.documentElement,c=navigator.connection,type=c?.effectiveType,isSlowConnection=c?.saveData||type==="slow-2g"||type==="2g";
  root.dataset.itemtraxxFallbackState="pending";
  window.setTimeout(()=>{if(root.dataset.itemtraxxAppMounted!=="true")root.dataset.itemtraxxFallbackState="slow"},isSlowConnection ? 400 : 3000);
})();
