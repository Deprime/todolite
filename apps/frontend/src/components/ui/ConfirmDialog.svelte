<script lang="ts">
  import { t } from '../../lib/texts';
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
    confirmLabel = t.common.save,
    danger = false,
    loading = false,
    onConfirm,
    onCancel,
  }: Props = $props();
</script>

<Modal {open} {title} onClose={onCancel}>
  <p class="text-sm/snug leading-relaxed text-muted">{message}</p>
  {#snippet footer()}
    <Button variant="ghost" onclick={onCancel} disabled={loading}>{t.common.cancel}</Button>
    <Button
      variant={danger ? 'danger' : 'primary'}
      onclick={onConfirm}
      {loading}
      data-autofocus={!danger || undefined}
    >
      {confirmLabel}
    </Button>
  {/snippet}
</Modal>
