(() => {
  const root = document.documentElement;
  const connection = typeof navigator !== "undefined" ? navigator.connection : undefined;
  const effectiveType = typeof connection?.effectiveType === "string" ? connection.effectiveType : "";
  const isSlowConnection =
    Boolean(connection?.saveData) || effectiveType === "slow-2g" || effectiveType === "2g";

  root.dataset.itemtraxxFallbackState = "pending";
  window.setTimeout(() => {
    if (root.dataset.itemtraxxAppMounted !== "true") {
      root.dataset.itemtraxxFallbackState = "slow";
    }
  }, isSlowConnection ? 400 : 3000);
})();
