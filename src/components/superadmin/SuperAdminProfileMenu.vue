<script setup lang="ts">
import { ref } from "vue";
import PlatformDialog from "./PlatformDialog.vue";
import Glyph from "../manager/Glyph.vue";
import { useTheme } from "../../composables/useTheme";
import { useLogout } from "../../composables/useLogout";
import { getAuthState } from "../../store/authState";
defineProps<{ collapsed: boolean; host?: boolean }>();
const emit = defineEmits<{ opened: [] }>();
const auth = getAuthState();
const { themeLabel, toggleTheme } = useTheme();
const { logout } = useLogout();
const open = ref(false);
async function signOut() {
  if (await logout()) open.value = false;
}
</script>
<template>
  <button
    class="mgr-row mgr-profile sa-profile-trigger"
    aria-haspopup="dialog"
    :aria-expanded="open"
    :aria-label="auth.email || 'Super admin'"
    @click="
      open = true;
      emit('opened');
    "
  >
    <Glyph name="user" /><span
      ><span class="sa-profile-name" data-session-replay-mask>{{ auth.email || "Super admin" }}</span
      ><small>Super admin</small></span
    ><Glyph name="settings" />
  </button>
  <Teleport defer to=".sa-shell" :disabled="!host">
    <PlatformDialog v-if="open" :title="auth.email || 'Super admin'" @close="open = false">
      <div class="menu sa-popover" role="menu">
        <RouterLink role="menuitem" class="quiet" to="/super-admin/settings" @click="open = false"
          ><Glyph name="settings" />Settings</RouterLink
        >
        <button
          role="menuitem"
          class="quiet sa-popover-item"
          @click="
            toggleTheme();
            open = false;
          "
        >
          <Glyph name="moon" />{{ themeLabel }}
        </button>
        <button role="menuitem" class="quiet sa-popover-item" @click="signOut">
          <Glyph name="out" />Sign out
        </button>
      </div>
    </PlatformDialog>
  </Teleport>
</template>
