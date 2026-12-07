<template>
  <addCustomProviderDialog v-model="editorVisible" :provider="provider" inline />
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { haishuyun } from "@toonflow/server/haishuyun";
import { customProviders } from "@/stores/settings";
import addCustomProviderDialog from "./addCustomProviderDialog.vue";

defineProps<{ visible?: boolean }>();
const editorVisible = ref(true);
const provider = computed(() => customProviders.value.find(item => item.id === haishuyun.id) ?? haishuyun);
</script>
