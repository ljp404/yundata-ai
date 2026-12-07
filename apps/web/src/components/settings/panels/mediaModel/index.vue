<template>
  <editProviderDialog v-if="provider" v-model="editorVisible" :provider="provider" inline @saved="provider = $event" />
  <el-alert v-else-if="error" :title="error" type="error" :closable="false" showIcon />
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import type { MediaProvider } from "@toonflow/provider-web/types";
import http from "@/lib/http";
import editProviderDialog from "./editProviderDialog.vue";

defineProps<{ visible?: boolean }>();
const editorVisible = ref(true);
const provider = ref<MediaProvider>();
const error = ref("");
onMounted(async () => {
  try {
    const providers = await http<MediaProvider[]>({ method: "GET", url: "/api/providers/media/list" });
    provider.value = providers.find(item => item.id === "haishuyun");
    if (!provider.value) throw new Error("海数云配置未加载，请重新启动客户端");
    if (provider.value.loadError) throw new Error(provider.value.loadError);
  } catch (cause) {
    provider.value = undefined;
    error.value = cause instanceof Error ? cause.message : "读取媒体模型失败";
  }
});
</script>
