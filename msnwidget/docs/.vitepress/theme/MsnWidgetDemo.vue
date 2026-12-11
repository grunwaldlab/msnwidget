<template>
  <div class="msn-widget-demo">
    <iframe
      :src="withBase(props.src)"
      :title="props.title"
      loading="lazy"
      allow="fullscreen"
    />
  </div>
</template>

<script setup>
import { withBase } from "vitepress";

const props = defineProps({
  src: {
    type: String,
    default: "/demo.html",
  },
  title: {
    type: String,
    default: "Interactive minimum spanning network widget demo",
  },
});
</script>

<style scoped>
.msn-widget-demo {
  width: 100%;
  height: min(68vh, 680px);
  min-height: 420px;
  margin: 1.5rem 0;
  overflow: hidden;
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  background: #fff;
}

iframe {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
}

@media (max-width: 640px) {
  .msn-widget-demo {
    height: 560px;
    min-height: 0;
  }
}
</style>
