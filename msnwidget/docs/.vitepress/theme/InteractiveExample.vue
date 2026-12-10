<template>
  <div ref="container" class="interactive-example">
    <div v-if="!isMounted" class="example-placeholder" :style="{ height }">
      Loading interactive example…
    </div>
    <iframe
      v-else-if="srcdoc"
      :srcdoc="srcdoc"
      :title="title"
      :style="{ height }"
      sandbox="allow-scripts"
      loading="lazy"
    />
    <div v-else class="example-error">
      No runnable HTML code block found immediately before this preview.
    </div>
  </div>
</template>

<script setup>
import { onMounted, ref } from "vue";
import { withBase } from "vitepress";

defineProps({
  height: {
    type: String,
    default: "560px",
  },
  title: {
    type: String,
    default: "Interactive code example",
  },
});

const container = ref(null);
const isMounted = ref(false);
const srcdoc = ref("");

onMounted(() => {
  isMounted.value = true;
  let previous = container.value?.previousElementSibling;
  while (previous && !previous.matches("div[class*='language-']")) {
    previous = previous.previousElementSibling;
  }

  const code = previous?.querySelector("pre code")?.textContent?.trim();
  if (!code) return;

  // The snippet remains the source of the preview. Its relative widget asset
  // URLs resolve against the current VitePress base path in dev and on Pages.
  const baseUrl = new URL(withBase("/"), window.location.href).href;
  const baseTag = `<base href="${baseUrl}">`;
  srcdoc.value = code.replace(/<head([^>]*)>/i, (head) => `${head}\n${baseTag}`);
});
</script>

<style scoped>
.interactive-example {
  width: 100%;
  margin: -0.25rem 0 2rem;
  overflow: hidden;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: #fff;
}

iframe {
  display: block;
  width: 100%;
  border: 0;
}

.example-placeholder,
.example-error {
  display: grid;
  place-items: center;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
  font-size: 0.9rem;
}
</style>
