(() => {
  "use strict";

  class LocalResourceManager {
    constructor() {
      this.resources = new Map();
      this.activeId = null;
      this.queue = Promise.resolve();
      this.running = false;
    }

    register(id, handlers = {}) {
      if (!id || typeof id !== "string") throw new TypeError("Identifiant de ressource invalide.");
      this.resources.set(id, {
        unload: typeof handlers.unload === "function" ? handlers.unload : null,
        kind: handlers.kind || "model"
      });
      return () => this.unregister(id);
    }

    unregister(id) {
      if (this.activeId === id) this.activeId = null;
      this.resources.delete(id);
    }

    withResource(id, task) {
      if (typeof task !== "function") return Promise.reject(new TypeError("La tâche locale doit être une fonction."));
      const execute = async () => {
        if (this.activeId && this.activeId !== id) {
          const previous = this.resources.get(this.activeId);
          if (previous?.unload) await previous.unload();
        }
        this.activeId = id;
        this.running = true;
        try {
          return await task();
        } finally {
          this.running = false;
        }
      };
      const result = this.queue.then(execute, execute);
      this.queue = result.then(() => undefined, () => undefined);
      return result;
    }

    async unload(id) {
      const execute = async () => {
        const target = id || this.activeId;
        if (!target) return;
        const entry = this.resources.get(target);
        if (entry?.unload) await entry.unload();
        if (this.activeId === target) this.activeId = null;
      };
      const result = this.queue.then(execute, execute);
      this.queue = result.then(() => undefined, () => undefined);
      return result;
    }

    async unloadAll() {
      const result = this.queue.then(async () => {
        for (const [id, entry] of this.resources.entries()) {
          if (entry.unload) await entry.unload();
          if (this.activeId === id) this.activeId = null;
        }
      });
      this.queue = result.then(() => undefined, () => undefined);
      return result;
    }

    snapshot() {
      return {
        activeId: this.activeId,
        running: this.running,
        registered: Array.from(this.resources.keys())
      };
    }
  }

  window.LlinkResourceManager = window.LlinkResourceManager || new LocalResourceManager();
})();