<script lang="ts">
  import { avatarColor, initials } from '../../lib/format';

  interface Props {
    user: { firstName: string; lastName: string | null; photoUrl?: string | null };
    /** Размер в пикселях. */
    size?: number;
  }

  let { user, size = 40 }: Props = $props();
</script>

{#if user.photoUrl}
  <img
    src={user.photoUrl}
    alt=""
    width={size}
    height={size}
    loading="lazy"
    class="shrink-0 rounded-full bg-surface object-cover"
  />
{:else}
  <span
    class="inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white select-none"
    style:width="{size}px"
    style:height="{size}px"
    style:font-size="{Math.round(size * 0.4)}px"
    style:background-color={avatarColor(`${user.firstName}${user.lastName ?? ''}`)}
    aria-hidden="true"
  >
    {initials(user)}
  </span>
{/if}
