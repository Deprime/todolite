<script lang="ts">
  import { m } from '../../paraglide/messages.js';
  import Button from './Button.svelte';
  import Modal from './Modal.svelte';

  interface Props {
    open: boolean;
    title: string;
    message: string;
    confirmLabel?: string;
    /** Подтверждающая кнопка описывает разрушительное действие. */
    danger?: boolean;
    /** Блокирует кнопки, пока действие выполняется. */
    loading?: boolean;
    onConfirm(): void;
    onCancel(): void;
  }

  let {
    open,
    title,
    message,
    confirmLabel,
    danger = false,
    loading = false,
    onConfirm,
    onCancel,
  }: Props = $props();

  // Значение по умолчанию — производное, а не параметр деструктуризации: текст задаётся один раз
  // при создании компонента и иначе не следовал бы за сменой языка интерфейса.
  const confirmText = $derived(confirmLabel ?? m.common_save());
</script>

<Modal {open} {title} onClose={onCancel}>
  <p class="text-sm/snug leading-relaxed text-muted">{message}</p>
  {#snippet footer()}
    <Button variant="ghost" onclick={onCancel} disabled={loading}>{m.common_cancel()}</Button>
    <Button
      variant={danger ? 'danger' : 'primary'}
      onclick={onConfirm}
      {loading}
      data-autofocus={!danger || undefined}
    >
      {confirmText}
    </Button>
  {/snippet}
</Modal>
