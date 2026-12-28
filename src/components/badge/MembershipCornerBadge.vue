<template>
  <span class="membership-corner-badge" aria-hidden="true" />
</template>

<style scoped>
.membership-corner-badge {
  position: absolute;
  right: 3px;
  bottom: 3px;
  z-index: 1;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--van-warning-color);
  outline: 1px solid var(--van-background-2);
  pointer-events: none;
}
</style>
