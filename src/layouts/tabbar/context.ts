import type { InjectionKey, Ref } from 'vue';

export const sidebarWidthKey: InjectionKey<Readonly<Ref<number>>> = Symbol('sidebarWidth');
