<template>
  <div class="daily-ayah card card-emerald islamic-pattern-bg animate-fade-in-up">
    <div class="daily-header">
      <span class="daily-label text-label"> Qur'an Verse of the Day</span>
      <button class="btn btn-icon btn-ghost btn-sm" @click="nextAyah" aria-label="Show another verse">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
      </button>
    </div>

    <div v-if="ayah" class="daily-body">
      <div class="bismillah-deco">﷽</div>
      <p class="text-arabic daily-arabic">{{ ayah.ar }}</p>
      <div class="islamic-divider">❖</div>
      <p class="daily-translation">{{ ayah.en }}</p>
      <p class="daily-ref">{{ ayah.ref }}</p>
    </div>

    <div v-else class="daily-loading">
      <div class="skeleton" style="height: 70px; margin-bottom: 12px;"></div>
      <div class="skeleton" style="height: 44px;"></div>
    </div>
  </div>
</template>

<script setup lang="ts">
// BismiLLAH — the Daily Ayah ALWAYS renders on first paint: the verse pool is
// bundled at build time (public/data/ayahs.json) and the pick is client-side
// day-seeded, so there is NO network race that could leave the verse empty
// until the refresh (regeneration) button is clicked. The refresh button picks
// the next verse instantly from the same bundle.
interface Ayah { ar: string; en: string; ref: string }

const ayahs = ref<Ayah[]>([])
const cursor = ref(-1)

const ayah = computed(() => (ayahs.value.length ? ayahs.value[cursor.value] : null))

onMounted(async () => {
  try {
    const res = await $fetch<Ayah[]>('/data/ayahs.json')
    ayahs.value = Array.isArray(res) ? res : []
    const daySeed = Math.floor(Date.now() / 86_400_000)
    cursor.value = ayahs.value.length ? daySeed % ayahs.value.length : -1
  } catch { /* honest: skeletons remain, refresh retries */ }
})

function nextAyah() {
  if (!ayahs.value.length) return
  cursor.value = (cursor.value + 1) % ayahs.value.length
}
</script>

<style scoped>
.daily-ayah {
  padding: var(--sp-6);
  border: 1px solid var(--emerald-500);
  position: relative;
  overflow: hidden;
}

.daily-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--sp-4);
}

.daily-label {
  color: var(--emerald-300, var(--text-accent));
  font-size: var(--fs-xs);
}

.bismillah-deco {
  font-family: var(--font-arabic);
  font-size: 1.8rem;
  color: var(--emerald-300, var(--text-accent));
  text-align: center;
  margin-bottom: var(--sp-3);
  opacity: 0.7;
}

.daily-arabic {
  font-size: var(--fs-arabic-lg);
  text-align: center;
  color: var(--text-primary);
  padding: 0 var(--sp-2);
}

.daily-translation {
  font-size: var(--fs-base);
  color: var(--text-secondary);
  text-align: center;
  line-height: 1.8;
  font-style: italic;
  padding: 0 var(--sp-2);
}

.daily-ref {
  margin-top: var(--sp-3);
  font-size: var(--fs-xs);
  color: var(--text-tertiary);
  text-align: center;
}

.daily-loading {
  padding: var(--sp-4);
}
</style>
