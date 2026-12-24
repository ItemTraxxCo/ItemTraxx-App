<template>
  <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">
    <path :d="icons[name]" />
  </svg>
</template>
<script setup lang="ts">
defineProps<{ name: string }>();
const icons: Record<string, string> = {
  home: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  box: "M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5M12 12v10M7.5 4.5l9 5",
  people:
    "M14 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 4a3.5 3.5 0 0 1 0 7M17 14q5 1 5 7",
  log: "M3 10a9 9 0 1 1 1 7M3 4v6h6M12 7v5l4 2",
  search: "M17 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0M16 16l5 5",
  back: "M9 5l-6 6 6 6M3 11h12a6 6 0 0 1 6 6v2",
  status: "M2 12h5l3-9 4 18 3-9h5",
  export: "M4 15v6h16v-6M12 3v12M6 9l6 6 6-6",
  archives: "M3 4h18v5H3zM5 9v11h14V9M10 13h4",
  upload: "M4 15v6h16v-6M12 15V3M6 9l6-6 6 6",
  code: "M2 5v14M6 5v11M9 5v14M14 5v14M17 5v11M22 5v14",
  settings: "M3 7h7m4 0h7M3 17h3m4 0h11M14 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M10 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  side: "M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M9 4v16",
  right: "M9 6l6 6-6 6",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  down: "M6 9l6 6 6-6",
  moon: "M21 14a9 9 0 0 1-11-11 9.2 9.2 0 1 0 11 11Z",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
  user: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0",
  close: "M6 6l12 12M6 18L18 6",
  out: "M5 19 19 5M6 5h13v13",
  in: "M19 5 5 19M5 6v13h13",
  pin: "M15 3l6 6-4 1-4 5v4l-8-8h4l5-4zM9 15l-6 6",
  team: "M5 21V3h14v18M3 21h18M9 7h1m4 0h1M9 11h1m4 0h1M10 21v-5h4v5",
  camera: "M3 6h4l2-3h6l2 3h4v14H3zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  scan: "M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5M3 12h18",
  tools: "M5 12h.1M12 12h.1M19 12h.1",
  check: "M4 12l5 5 11-11",
  plus: "M5 12h14M12 5v14",
  inbox:'M2 13l4-9h12l4 9v7H2zM2 13h6l2 3h4l2-3h6',
  chat:'M4 4h16v13H9l-5 4zM8 9h8M8 12h5',
  news:'M3 10l16-6v15L3 14zM6 15l2 6h3l-2-5',
  shield:'M12 2l8 3v7q0 6-8 10-8-4-8-10V5zM9 12l2 2 4-5',
  sales:'M4 18l6-7 4 3 7-9M14 5h7v7',
  card:'M3 5h18v14H3zM3 10h18M7 15h3',
};
</script>
