<template>
  <section class="updates ph-no-capture ph-no-record rr-block" data-session-replay-mask data-ph-no-capture>
    <h3>Updates</h3>
    <div class="thread" aria-live="polite">
      <article v-for="entry in entries" :key="entry.id">
        <div class="entry-heading">
          <span v-if="'status' in entry" class="status-label" :class="entry.status">{{ entry.author }}</span>
          <strong v-else>{{ entry.author }}</strong>
          <time :datetime="entry.created">{{ activityTime(entry.created) }}</time>
        </div>
        <p v-if="entry.text">{{ entry.text }}</p>
    <button v-for="(image,n) in entry.photos" :key="n" class="thumbnail" @click="preview=image">
     <img data-session-replay-mask :src="source(image)" :alt="'View attachment '+(n+1)"/>
    </button>
   </article>
      <SkeletonLoader v-if="loading" variant="table" :rows="3" :columns="1" />
      <button v-else-if="error" @click="load">Updates unavailable. Retry</button>
      <button v-else-if="cursor" @click="load">Older comments</button>
    </div>
    <form @submit.prevent="post">
      <textarea v-model="text" maxlength="2000" rows="3" placeholder="Write a comment…" aria-label="Comment"
        :disabled="busy" autocomplete="off" />
      <div>
        <button v-for="(photo,i) in photos" :key="i" class="thumbnail" type="button" :disabled="busy"
          @click="photos.splice(i,1)"><img data-session-replay-mask :src="source(photo)" alt="Remove attachment"/> ×</button>
      </div>
      <p v-if="message" role="alert">{{ message }}</p>
      <div class="spread">
        <input ref="picker" type="file" hidden accept="image/jpeg,image/png,image/webp" multiple
          @change="attach" />
        <button type="button" :disabled="busy||photos.length>=3"
          class="quiet" @click="picker?.click()"><Glyph name="camera"/>Attach photos</button>
        <button class="button-primary"
          :disabled="busy||loading||error||(!text.trim()&&!photos.length)">Post comment</button>
      </div>
    </form>
    <Dialog v-if="preview" title="Attachment"
      @close="preview=''"><img data-session-replay-mask style="width:100%" :src="source(preview)" alt="Comment attachment"/></Dialog>
  </section>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { managerRequest, type Update } from "../../services/managerService";
import type { StatusHistoryItem } from "../../services/adminOpsService";
import { formatItemStatus } from "../../utils/itemStatus";
import SkeletonLoader from "../SkeletonLoader.vue";
import { activityTime } from "./activityTime";
import Glyph from "./Glyph.vue";
import Dialog from "./Dialog.vue";
const props = defineProps<{ id: string; history: StatusHistoryItem[] }>();
const text = ref(""), photos = ref<string[]>([]), preview = ref(""), picker = ref<HTMLInputElement>();
const loading = ref(false), busy = ref(false), error = ref(false), message = ref("");
const cursor = ref<string | null>(null), comments = ref<Update[]>([]);
const entries = computed(() =>
  [
    ...comments.value,
    ...props.history.map((h) => ({
      id: h.id,
      created: h.changed_at,
      status: h.status,
      author: formatItemStatus(h.status),
      text: h.note,
      photos: [] as string[],
    })),
  ].sort((a, b) => Date.parse(b.created) - Date.parse(a.created))
);
const source = (data: string) => "data:image/jpeg;base64," + data;
async function load() {
  loading.value = true;
  error.value = false;
  try {
    const result = await managerRequest<{ updates: Update[]; cursor: string | null }>("updates_list", {
      item_id: props.id,
      cursor: cursor.value,
    });
    comments.value.push(...result.updates);
    cursor.value = result.cursor;
  } catch {
    error.value = true;
  } finally {
    loading.value = false;
  }
}
onMounted(load);
async function attach() {
  const input = picker.value!, files = Array.from(input.files || []);
  input.value = "";
  message.value = "";
  busy.value = true;
  try {
    if (files.length + photos.value.length > 3) {
      message.value = "Attach up to three photos.";
      return;
    }
    for (const file of files) {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 12 * 1024 * 1024) {
        throw Error();
      }
      const bitmap = await createImageBitmap(file);
      try {
        const canvas = document.createElement("canvas");
        for (const size of [1280, 960, 720, 480]) {
          const ratio = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
          canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
          canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
          canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          const data = canvas.toDataURL("image/jpeg", .78).split(",")[1];
          if (data && data.length <= 280000) {
            photos.value.push(data);
            break;
          }
          if (size === 480) throw Error();
        }
      } finally {
        bitmap.close();
      }
    }
  } catch {
    message.value = "Use a JPEG, PNG or WebP image up to 12 MB.";
  } finally {
    busy.value = false;
  }
}
async function post() {
  if (busy.value || error.value || loading.value || (!text.value.trim() && !photos.value.length)) return;
  busy.value = true;
  message.value = "";
  try {
    const { update } = await managerRequest<{ update: Update }>("updates_post", {
      item_id: props.id,
      text: text.value,
      photos: photos.value,
    });
    comments.value.unshift(update);
    text.value = "";
    photos.value = [];
  } catch {
    message.value = "Couldn’t confirm the post. Check updates before retrying.";
  } finally {
    busy.value = false;
  }
}
</script>
<style scoped>
.updates {
  display: flex;
  flex-direction: column;
  min-height: min(420px,55vh);
  min-width: 0;
  overflow-wrap: anywhere;
}
.entry-heading { display:flex; flex-wrap:wrap; justify-content:space-between; gap:6px; }
.entry-heading time { color:var(--muted); font-size:12px; margin-left:auto; }
.manager .updates form .quiet { padding-inline:0; color:var(--muted); }
.manager .updates form .quiet svg { width:14px; }
h3 { margin: 0; padding: 4px 36px 16px 0; border-bottom:1px solid var(--border); }
form { margin-top:auto; border:1px solid var(--border); border-radius:10px; padding:10px; }
form:focus-within { border-color:var(--muted); }
.manager .updates form textarea { background:transparent; box-shadow:none; border:0; resize:vertical; padding:6px; }
.thread {
  max-height: 36vh;
  overflow: auto;
  margin-bottom: 14px;
}
article {
  border-bottom: 1px solid var(--border);
  padding: 15px 0;
  font-size: 13px;
}
p {
  white-space: pre-wrap;
  margin: 6px 0;
}
.thumbnail {
  padding: 3px;
  display: inline-flex;
  align-items: center;
  margin: 4px;
}
.thumbnail img {
  width: 60px;
  height: 60px;
  object-fit: cover;
  border-radius: 6px;
}
textarea {
  width: 100%;
  font: inherit;
}
input[hidden] {
  display: none;
}
</style>
