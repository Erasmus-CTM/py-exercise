# Development notes

## Standalone Python worker

Python programs and authored tests run in a fresh private `CTMWorker` for each
Check, not in the notebook's worker or on the browser's main thread. The
first unused worker starts on page load, and editing can prepare another.
Checks are queued to limit memory use. After a Check the worker is terminated,
including on Stop, editing or failure; no executed interpreter is reused.
Discarding the worker does not discard the editor text or a completed
Check result. Editing the code invalidates the previous result. Infrastructure
failures and output overflow do not publish a grade.

Learner stdout streams to the exercise, `plt.show()` produces PNG images, and
authored-test output stays private. Interactive `input()` requires a secure,
cross-origin isolated page; otherwise the exercise explains the limitation
without recording a verdict. Output and images have bounded capture budgets.
