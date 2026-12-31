# opencode-todo

A GitHub Actions workflow that installs OpenCode v2 (2.7.0), asks the free DeepSeek model to build what the prompt describes, and commits the `<name>/` folder to a new branch `opencode/<name>-<run id>`.

Run it from **Actions → OpenCode todo → Run workflow**. Set the prompt and the folder name (default `todo`). To continue work from an earlier result, choose its branch in **Run workflow**.
