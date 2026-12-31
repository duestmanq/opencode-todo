(function () {
  "use strict";

  var STORAGE_KEY = "todo.tasks.v1";

  var form = document.getElementById("todo-form");
  var input = document.getElementById("todo-input");
  var list = document.getElementById("todo-list");
  var emptyState = document.getElementById("empty-state");
  var summary = document.getElementById("summary");

  var tasks = loadTasks();

  function loadTasks() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter(function (task) {
          return task && typeof task.text === "string";
        })
        .map(function (task) {
          return {
            id: typeof task.id === "string" ? task.id : makeId(),
            text: task.text,
            completed: Boolean(task.completed),
          };
        });
    } catch (err) {
      return [];
    }
  }

  function saveTasks() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
    } catch (err) {
      // Storage may be unavailable (private mode, quota); keep working in memory.
    }
  }

  function makeId() {
    return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  }

  function render() {
    list.innerHTML = "";

    tasks.forEach(function (task) {
      var item = document.createElement("li");
      item.className = "todo-item" + (task.completed ? " completed" : "");
      item.dataset.id = task.id;

      var checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = task.completed;
      checkbox.setAttribute("aria-label", "Mark \"" + task.text + "\" as complete");
      checkbox.addEventListener("change", function () {
        toggleTask(task.id);
      });

      var text = document.createElement("span");
      text.className = "todo-text";
      text.textContent = task.text;

      var deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "delete-btn";
      deleteBtn.setAttribute("aria-label", "Delete \"" + task.text + "\"");
      deleteBtn.title = "Delete";
      deleteBtn.textContent = "\u00d7";
      deleteBtn.addEventListener("click", function () {
        deleteTask(task.id);
      });

      item.appendChild(checkbox);
      item.appendChild(text);
      item.appendChild(deleteBtn);
      list.appendChild(item);
    });

    emptyState.hidden = tasks.length > 0;
    updateSummary();
  }

  function updateSummary() {
    var total = tasks.length;
    var remaining = tasks.filter(function (task) {
      return !task.completed;
    }).length;

    if (total === 0) {
      summary.textContent = "Nothing here yet.";
    } else if (remaining === 0) {
      summary.textContent = "All " + total + " task" + (total === 1 ? "" : "s") + " complete.";
    } else {
      summary.textContent = remaining + " of " + total + " remaining";
    }
  }

  function addTask(text) {
    tasks.push({ id: makeId(), text: text, completed: false });
    saveTasks();
    render();
  }

  function toggleTask(id) {
    tasks = tasks.map(function (task) {
      return task.id === id
        ? { id: task.id, text: task.text, completed: !task.completed }
        : task;
    });
    saveTasks();
    render();
  }

  function deleteTask(id) {
    tasks = tasks.filter(function (task) {
      return task.id !== id;
    });
    saveTasks();
    render();
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    var text = input.value.trim();
    if (!text) {
      input.value = "";
      return;
    }
    addTask(text);
    input.value = "";
    input.focus();
  });

  render();
})();
