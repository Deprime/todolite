<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';

  type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

  interface Props extends HTMLButtonAttributes {
    variant?: Variant;
    size?: 'sm' | 'md';
    /** Растянуть на всю ширину контейнера. */
    block?: boolean;
    /** Показывает индикатор и блокирует кнопку. */
    loading?: boolean;
    icon?: Snippet;
    children?: Snippet;
  }

  let {
    variant = 'primary',
    size = 'md',
    block = false,
    loading = false,
    icon,
    children,
    class: className = '',
    type = 'button',
    disabled,
    ...rest
  }: Props = $props();

  const variants: Record<Variant, string> = {
    primary: 'bg-btn text-btn-text',
    secondary: 'bg-surface text-link',
    ghost: 'bg-transparent text-link',
    danger: 'bg-danger/10 text-danger',
  };
</script>

<button
  {type}
  class="inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-[opacity,transform,background-color] duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 {variants[
    variant
  ]} {size === 'sm' ? 'h-9 px-3 text-sm' : 'h-11 px-4 text-sm/snug'} {block
    ? 'w-full'
    : ''} {className}"
  disabled={disabled || loading}
  {...rest}
>
  {#if loading}
    <LoaderCircle class="animate-spin" size={18} aria-hidden="true" />
  {:else if icon}
    {@render icon()}
  {/if}
  {#if children}
    {@render children()}
  {/if}
</button>
