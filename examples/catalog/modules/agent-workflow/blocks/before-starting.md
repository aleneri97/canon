## Before starting

**Make your assumptions explicit.** If the task admits two reasonable readings,
present them and ask; do not pick one silently and build on it.

**The simplest thing that solves the task.** No speculative features, no
configuration nobody asked for, no error handling for cases that cannot
happen. Every extra line is a line someone will have to maintain.

**Define how it is verified before writing.** Turn "add validation" into
"a test with invalid inputs that passes". If you cannot say how you will know
you are done, you do not understand the task yet.
