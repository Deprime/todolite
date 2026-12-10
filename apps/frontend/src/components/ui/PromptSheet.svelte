<script lang="ts">
  import { normalizeSingleLine } from '@todolite/shared/utils';

  import { t } from '../../lib/texts';
  import { ApiError } from '../../services/api';
  import BottomSheet from './BottomSheet.svelte';
  import Button from './Button.svelte';
  import Input from './Input.svelte';

  interface Props {
    open: boolean;
    title: string;
    label: string;
    /** Исходное значение (для переименования). */
    value?: string;
    submitLabel?: string;
    maxlength?: number;
    /** Может вернуть промис: кнопка показывает индикатор до его завершения. */
    onSave(value: string): void | Promise<void>;
    onClose(): void;
  }

  let {
    open,
    title,
    label,
    value: initial = '',
    submitLabel = t.common.save,
    maxlength = 100,
    onSave,
    onClose,
  }: Props = $props();

  const formId = `prompt-${Math.random().toString(36).slice(2, 8)}`;

  let value = $state('');
  let error = $state<string | null>(null);
  let saving = $state(false);

  // Каждое открытие начинается с чистой формы.
  $effect(() => {
    if (open) {
      value = initial;
      error = null;
      saving = false;
    }
  });

  const submit = async () => {
    const clean = normalizeSingleLine(value);
    if (!clean || saving) return;
    saving = true;
    error = null;
    try {
      await onSave(clean);
      onClose();
    } catch (caught) {
      error = caught instanceof ApiError ? caught.message : t.errors.unknown;
    } finally {
      saving = false;
    }
  };
</script>

<BottomSheet {open} {title} {onClose}>
  <form
    id={formId}
    onsubmit={(event) => {
      event.preventDefault();
      void submit();
    }}
  >
    <Input bind:value {label} {maxlength} {error} autofocus />
  </form>
  {#snippet footer()}
    <Button block type="submit" form={formId} loading={saving} disabled={!value.trim()}>
      {submitLabel}
    </Button>
  {/snippet}
</BottomSheet>
