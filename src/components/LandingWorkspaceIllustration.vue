<script setup lang="ts">
defineProps<{ type: "desk" | "office" | "studio" | "shop" }>();
</script>

<template>
  <svg viewBox="0 0 160 160" fill="none" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
    <path d="M7 119 80 90l73 29-73 30Z" fill="#cbdede" opacity=".55" transform="translate(0 4)" />
    <g stroke="#9fbbbb" stroke-width="1">
      <path d="M7 115v5l73 29 73-29v-5" fill="#dce9e8" />
      <path d="M7 115l73-29 73 29-73 29Z" fill="#f8fcfc" />
      <path d="M80 144v5" />
    </g>
    <g stroke="#344650" stroke-width="1.5" fill="white">
      <g v-if="type === 'office'">
        <path d="M32 34 78 15l50 20-46 19Z" fill="#f6fbfc" />
        <path d="M32 34v78l50 20V54Z" />
        <path d="M128 35v78l-46 19V54Z" fill="#dde8e9" />
        <g transform="matrix(1 .4 0 1 32 34)">
          <path v-for="y in [8,24,40]" :key="y" :d="`M5 ${y}h40v9H5Z`" fill="#c3ebea" />
          <path v-for="x in [15,25,35]" :key="x" :d="`M${x} 8v9m0 7v9m0 7v9`" />
          <path d="M16 78V58h18v20Zm9 0V58" fill="#85bdbf"/>
          <path d="M9 55h32v4H9Z" />
        </g>
        <g transform="matrix(1 -.413 0 1 82 54)">
          <path v-for="y in [8,24,40,56]" :key="y" :d="`M5 ${y}h36v9H5Z`" fill="#88c4c7"/>
          <path v-for="x in [14,23,32]" :key="x" :d="`M${x} 8v9m0 7v9m0 7v9m0 7v9`" />
        </g>
        <path d="M60 30v-9l17-7 21 8v9l-17 7Z" />
        <path d="m81 29 17-7v9l-17 7Z" fill="#cddcde"/>
        <path d="m60 21 21 8" />
      </g>
      <g v-else-if="type === 'studio'">
        <path d="m21 64 55-22 63 25-55 22Z" fill="#eef6f6"/>
        <path d="M21 64v44l63 25V89Z" />
        <path d="M139 67v44l-55 22V89Z" fill="#dfeaec"/>
        <path d="M21 70 84 95l55-22"/>
        <g transform="matrix(1 .397 0 1 21 64)">
          <path d="M5 12h53v9H5Z" fill="#b0e5e3"/>
          <path d="M13 12v9m9-9v9m9-9v9m9-9v9m9-9v9" />
          <path d="M5 28h24v10H5ZM36 44V27h18v17m-9-17v17" fill="#c3ebea"/>
          <path d="M13 28v10m8-10v10" />
        </g>
        <g transform="matrix(1 -.4 0 1 84 89)">
          <path d="M6 12h43v9H6Zm0 16h43v10H6Z" fill="#96c9c9"/>
          <path d="M17 12v9m11-9v9m11-9v9M17 28v10m11-10v10m11-10v10" />
        </g>
        <path d="m43 57 24-10 12 5v8L55 70l-12-5Z"/>
        <path d="m43 57 12 5v8m0-8 24-10" />
        <path d="m82 68 21-8 12 5-21 8Z" fill="#85bdbf"/>
        <path d="m90 65 12 5m-5-8 12 5"/>
      </g>
      <g v-else-if="type === 'shop'">
        <path d="M21 69 48 48l34 46v40l-61-24Z" />
        <path d="M48 48 106 25l34 46-58 23Z" fill="#e8f0f1" />
        <path d="M82 94v40l58-23V71Z" fill="#dce8e8"/>
        <path d="m60 44 33 45m-21-50 33 45m-21-50 33 45m-21-50 33 45" stroke="#9eb3b7" />
        <g transform="matrix(1 .397 0 1 21 69)">
          <path d="M8 41V10h31v31Z" fill="#ecf6f5" />
          <path d="M8 17h31M8 23h31M8 29h31M8 35h31" stroke="#79949b"/>
          <path d="M45 41V20h10v21Z" fill="#8ecdcf" />
          <path d="M22-8h12v8H22Z" fill="#bae2e4" />
        </g>
        <g transform="matrix(1 -.397 0 1 82 94)">
          <path d="M6 8h46v12H6Z" fill="#92cace"/>
          <path d="M17 8v12M29 8v12M41 8v12" />
          <path d="M7 26v9m7-9v9m7-9v9m7-9v9m7-9v9m7-9v9m7-9v9" stroke="#acc2c6" />
        </g>
      </g>
      <g v-else>
        <path d="M25 78v31l6 2V80Zm68 27v31l6-2v-31Zm38-18v30l5-2V85Z" fill="#c2d3d5"/>
        <path d="M18 72v7l76 30 48-19v-7Z" fill="#dae6e6" />
        <path d="M18 72 66 53l76 30-48 19Z" fill="#fafcfc" />
        <path d="m57 72 16-6 19 7-16 7Z" fill="#b2cacb"/>
        <path d="M72 70V55l8 3v15Z"/>
        <path d="M44 55V19l62 25v36Z" fill="#edf3f4"/>
        <path d="M44 19l5-2 62 25v36l-5 2V44Z" fill="#bcced0"/>
        <path d="M48 51V26l54 21v26Z" fill="#c7eded"/>
        <path d="m48 43 14-6 18 20 10-4 12 16v4L48 51Z" fill="#87c9c8" stroke="none"/>
        <path d="m51 79 11-4 30 12-11 4Z" fill="#ccdcdf"/>
        <path d="m99 86 5-2q5-1 6 2l-6 3Z"/>
        <path d="M107 80V66l11-4 11 5v13l-11 4Z" fill="#fff"/>
        <path d="m107 66 11 4 11-3m-11 3v14" />
      </g>
    </g>
  </svg>
</template>
