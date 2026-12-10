<script lang="ts">
  import type { FullAutoFill } from 'svelte/elements';
  interface Props {
    label?: string;
    value?: string;
    placeholder?: string;
    maxlength?: number;
    error?: string | null;
    type?: 'text' | 'search';
    autocomplete?: FullAutoFill;
    enterkeyhint?: 'done' | 'go' | 'next' | 'send';
    /** Сфокусировать поле, когда откроется содержащий его диалог. */
    autofocus?: boolean;
    class?: string;
  }

  let {
    label = '',
    value = $bindable(''),
    placeholder = '',
    maxlength,
    error = null,
    type = 'text',
    autocomplete = 'off',
    enterkeyhint = 'done',
    autofocus = false,
    class: className = '',
  }: Props = $props();

  let input = $state<HTMLInputElement>();

  /** Доступно через `bind:this`: сфокусировать поле после открытия диалога. */
  export function focus(): void {
    input?.focus();
  }

  const id = `field-${Math.random().toString(36).slice(2, 8)}`;
</script>

<div class={className}>
  {#if label}
    <label class="mb-1 block text-xs font-medium text-muted" for={id}>{label}</label>
  {/if}
  <input
    bind:this={input}
    bind:value
    {id}
    {type}
    {placeholder}
    {maxlength}
    {autocomplete}
    {enterkeyhint}
    data-autofocus={autofocus || undefined}
    aria-invalid={error ? 'true' : undefined}
    aria-describedby={error ? `${id}-error` : undefined}
    class="h-11 w-full rounded-xl bg-surface px-3 text-xs/snug transition-[box-shadow] duration-150 outline-none placeholder:text-hint focus:ring-2 focus:ring-btn/40"
  />
  {#if error}
    <p class="mt-1 text-xs text-danger" id={`${id}-error`}>{error}</p>
  {/if}
</div>
