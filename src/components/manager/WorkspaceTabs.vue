<template>
  <nav aria-label="Workspace settings" class="workspace-tabs">
    <RouterLink to="/settings/organization">General</RouterLink>
    <RouterLink to="/admin/accounts">Workspace accounts</RouterLink>
    <RouterLink to="/admin/settings/sso">Enterprise SSO</RouterLink>
  </nav>
</template>
<style scoped>
.workspace-tabs {
  display: flex;
  gap: 18px;
  border-bottom: 1px solid var(--border);
  margin: 16px 0 12px;
  overflow-x: auto;
}
.workspace-tabs a {
  color: var(--muted);
  padding: 8px 0;
  white-space: nowrap;
  text-decoration: none;
  border-bottom: 2px solid transparent;
  transition: color .15s, border-color .15s;
}
.workspace-tabs a:hover, .workspace-tabs a[aria-current] { color: var(--text); }
.workspace-tabs a[aria-current] { border-color: currentColor; }
@media (max-width:480px) {
  .workspace-tabs { font-size: 12px; gap: 12px; }
}
</style>
