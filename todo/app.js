(() => {
  'use strict';

  const STORAGE_KEY = 'opencode.todo.tasks.v1';
  const MAX_LENGTH = 200;
  const FILTERS = ['all', 'active', 'completed'];

  const TRASH_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<path d="M4 7h16"/>' +
    '<path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>' +
    '<path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12"/>' +
    '<path d="M10 11v5M14 11v5"/>' +
    '</svg>';

  const form = document.getElementById('todo-form');
  const input = document.getElementById('todo-input');
  const list = document.getElementById('todo-list');
  const emptyState = document.getElementById('empty-state');
  const toolbar = document.getElementById('toolbar');
  const filterButtons = Array.from(document.querySelectorAll('[data-filter]'));
  const footer = document.getElementById('app-footer');
  const itemsLeft = document.getElementById('items-left');
  const clearCompletedBtn = document.getElementById('clear-completed');
  const storageNotice = document.getElementById('storage-notice');

  let storageAvailable = true;
  let filter = 'all';
  let tasks = loadTasks();

  /* ---------- Storage ---------- */

  function readStorage() {
    try {
      return window.localStorage.getItem(STORAGE_KEY);
    } catch (error) {
      storageAvailable = false;
      return null;
    }
  }

  function writeStorage() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
      storageAvailable = true;
    } catch (error) {
      // Private mode, quota exceeded, or storage disabled: keep working in memory.
      storageAvailable = false;
    }
  }

  function createId() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        return window.crypto.randomUUID();
      }
    } catch (error) {
      // Fall through to the non-crypto id below.
    }
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function loadTasks() {
    const raw = readStorage();
    if (!raw) return [];

    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];

      return parsed
        .filter((item) => item && typeof item.text === 'string')
        .map((item) => ({
          id: typeof item.id === 'string' && item.id ? item.id : createId(),
          text: item.text.trim().slice(0, MAX_LENGTH),
          done: item.done === true,
        }))
        .filter((item) => item.text.length > 0);
    } catch (error) {
      // Ignore corrupted data rather than breaking the app.
      return [];
    }
  }

  /* ---------- Helpers ---------- */

  function save() {
    writeStorage();
    render();
  }

  function getVisibleTasks() {
    if (filter === 'active') return tasks.filter((task) => !task.done);
    if (filter === 'completed') return tasks.filter((task) => task.done);
    return tasks;
  }

  function emptyMessage() {
    if (tasks.length === 0) return 'No tasks yet. Add your first task above.';
    if (filter === 'active') return 'No active tasks — everything is done.';
    if (filter === 'completed') return 'No completed tasks yet.';
    return 'No tasks to show.';
  }

  function createTaskElement(task) {
    const item = document.createElement('li');
    item.className = 'todo-item' + (task.done ? ' is-done' : '');
    item.dataset.id = task.id;

    const checkLabel = document.createElement('label');
    checkLabel.className = 'todo-check';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = task.done;
    checkbox.setAttribute(
      'aria-label',
      (task.done ? 'Mark as active: ' : 'Mark as complete: ') + task.text
    );

    const checkmark = document.createElement('span');
    checkmark.className = 'checkmark';
    checkmark.setAttribute('aria-hidden', 'true');
    checkLabel.append(checkbox, checkmark);

    const text = document.createElement('span');
    text.className = 'todo-text';
    text.textContent = task.text;

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'delete-btn';
    deleteBtn.dataset.action = 'delete';
    deleteBtn.setAttribute('aria-label', 'Delete: ' + task.text);
    deleteBtn.innerHTML = TRASH_ICON;

    item.append(checkLabel, text, deleteBtn);
    return item;
  }

  /* ---------- Rendering ---------- */

  function render() {
    if (tasks.length === 0) filter = 'all';

    const visible = getVisibleTasks();
    list.replaceChildren(...visible.map(createTaskElement));

    emptyState.hidden = visible.length > 0;
    emptyState.textContent = emptyMessage();
    toolbar.hidden = tasks.length === 0;

    filterButtons.forEach((button) => {
      const isActive = button.dataset.filter === filter;
      button.classList.toggle('is-active', isActive);
      button.setAttribute('aria-pressed', String(isActive));
    });

    const remaining = tasks.filter((task) => !task.done).length;
    itemsLeft.textContent = remaining === 1 ? '1 item left' : remaining + ' items left';
    clearCompletedBtn.disabled = !tasks.some((task) => task.done);
    footer.hidden = tasks.length === 0;

    storageNotice.hidden = storageAvailable;
  }

  /* ---------- Events ---------- */

  form.addEventListener('submit', (event) => {
    event.preventDefault();

    const text = input.value.replace(/\s+/g, ' ').trim().slice(0, MAX_LENGTH);
    if (!text) {
      input.value = '';
      input.focus();
      return;
    }

    tasks.push({ id: createId(), text: text, done: false });
    filter = 'all';
    input.value = '';
    save();
    input.focus();
  });

  list.addEventListener('change', (event) => {
    const checkbox = event.target.closest('input[type="checkbox"]');
    if (!checkbox) return;

    const item = checkbox.closest('.todo-item');
    const task = item && tasks.find((entry) => entry.id === item.dataset.id);
    if (!task) return;

    task.done = checkbox.checked;
    save();
  });

  list.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action="delete"]');
    if (!button) return;

    const item = button.closest('.todo-item');
    if (!item) return;

    const index = tasks.findIndex((entry) => entry.id === item.dataset.id);
    if (index === -1) return;

    tasks.splice(index, 1);
    save();

    // The button that had focus is gone, so move focus somewhere sensible.
    const nextButton = list.querySelector('.delete-btn');
    if (nextButton) {
      nextButton.focus();
    } else {
      input.focus();
    }
  });

  filterButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const next = button.dataset.filter;
      if (!FILTERS.includes(next)) return;
      filter = next;
      render();
    });
  });

  clearCompletedBtn.addEventListener('click', () => {
    tasks = tasks.filter((task) => !task.done);
    save();
    if (tasks.length === 0) input.focus();
  });

  // Keep multiple open tabs in sync.
  window.addEventListener('storage', (event) => {
    if (event.key !== null && event.key !== STORAGE_KEY) return;
    tasks = loadTasks();
    render();
  });

  render();
})();
