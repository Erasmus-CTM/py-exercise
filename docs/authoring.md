# Author your first activity

Start with [the rendered examples](https://erasmus-ctm.github.io/py-exercise/example.html).  The extension setup is described
separately in [Installation and setup](installation.md).

[Example source — download and open in your editor](https://github.com/Erasmus-CTM/py-exercise/blob/main/example.qmd).
Use GitHub’s **Download raw file** button and open the file in an editor such as
**VS Code**. [Getting all the accompanying files](example-source.md).

## Give students something to work on

Copy this activity into your Quarto page and adapt its task to your lesson.

````markdown
```{.py-exercise}
#| label: price-with-tax
#| task: Complete price_with_tax to return price plus tax. The rate is a decimal.
def price_with_tax(price, rate):
    tax = price * rate
    return price  # TODO: include tax

## TESTS ##
check(price_with_tax(100, 0.25), 125)
check(price_with_tax(80, 0), 80, "A zero rate leaves the price unchanged.")
```
````

Code above `## TESTS ##` appears in the editor. Each `check(...)` line below it is one test of the student's work: what
the code gives, the value it should give and, if you like, a hint. Without a hint, a failed test tells the student
what was expected and what the code gave: here "`price_with_tax(100, 0.25)` should give 125, but gave 100." Numbers
may differ by rounding errors (decimals such as `0.1 + 0.2` still pass), and lists, tuples and NumPy arrays are
compared item by item. The `task` line tells feedback what the assignment is; keep it consistent with the visible
instructions. Include both ordinary cases and cases students might overlook.

For a test that `check` cannot express, such as checking what the code prints, an ordinary `assert` with a message
works too. The [reference](reference.md#writing-tests) lists the rules of `check` and shows an example.

## Try it as a student

Make a plausible mistake, then correct it. Does the task give enough information?
Does the feedback help with the next step? Try a correct response as well as an
incomplete one. Adjust the instructions until the activity supports the learning
goal you had in mind.

## Choose the kind of help

A *feedback policy* is a named set of instructions for the help you want to offer.
For example, you might want a question during practice and a fuller explanation
afterwards. Put the instructions in a file such as `feedback.yml`:

```yaml
ai-feedback:
  policies:
    gentle-coach:
      max-words: 120
      steps:
        - step-prompt: Ask one useful question without giving the answer.
        - step-prompt: Explain the relevant idea and suggest a next step.
```

Load it in the page's front matter:

```yaml
ai-feedback:
  policy-files: feedback.yml
  policy: gentle-coach
```

Select it in an exercise with `#| feedback-policy: gentle-coach`.
Keep the instructions in YAML; the exercise contains only their name. You can
reuse the same instructions in many activities. Each successful Feedback request
moves to the next hint, and the final hint repeats. A new Check or Run starts
the sequence again by default.

## Help feedback stay close to your lesson

Feedback normally uses nearby explanatory text. Put the method or terminology
you have taught before the activity. For a particular definition or formula,
you can select a named passage instead. Use `context: none` when the activity
should stand on its own (on text activities, write `context="none"`). For
Python exploration, use `feedback-context` to distinguish this from execution
settings. [Detailed context options](reference.md).

## Let students ask for feedback

With the default **Copy prompt** setting, Feedback prepares a message containing
the task and current response. Copy it into an AI chat you already use. For a
reply inside the exercise page, use the AI service arranged for your course;
the connection details are in the [setup guide](installation.md).

## Compare teaching approaches

The [Python comparison source — download and open in your editor](https://github.com/Erasmus-CTM/py-exercise/blob/main/examples/_feedback-policies.qmd) compares two kinds of
debugging help and two kinds of code review. Both versions in each pair keep the
task, starter and tests identical. Adapt the [feedback instructions](../feedback/python-policies.yml)
to change what the help focuses on, rather than changing the assignment.

[All options](reference.md) · [Project overview](../README.md)
