<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  type Tone = 'neutral' | 'danger';

  interface Props extends HTMLButtonAttributes {
    /** Назначение кнопки для программ чтения с экрана и подсказки. */
    label: string;
    tone?: Tone;
    /** Иконка — единственное содержимое кнопки. */
    children: Snippet;
  }

  let {
    label,
    tone = 'neutral',
    children,
    class: className = '',
    disabled,
    ...rest
  }: Props = $props();
</script>

<button
  type="button"
  aria-label={label}
  title={label}
  class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors duration-150 active:bg-divider disabled:pointer-events-none disabled:opacity-40 {tone ===
  'danger'
    ? 'text-danger'
    : 'text-link'} {className}"
  {disabled}
  {...rest}
>
  {@render children()}
</button>
