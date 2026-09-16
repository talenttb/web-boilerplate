---
name: brepl
description: Load before running any Clojure code through brepl. Teaches the heredoc pattern plus this project's port (`--p`) and reload (`(user/reset)`) conventions. Triggers: brepl, REPL, eval, nrepl, user/reset.
---

# brepl - Evaluating Clojure Code

## Overview

brepl is a REPL client for evaluating Clojure expressions. This skill teaches the heredoc pattern for reliable code evaluation, plus the conventions this project depends on.

## Project Conventions (mingsheng)

- **Port**: brepl reads the port from `.nrepl-port` in the current directory. When more than one JVM is running (worktrees started by `/run-attest`), pass it explicitly with `brepl --p <port>` and take the value from that worktree's `.nrepl-port` file, not from memory.
- **Reload after editing `src/`**: run `(user/reset)` and look for the `✓ Code reloaded` line. `:reload`, `:reload-all`, and `(ns ...)` inside brepl are not used here: they corrupt the running JVM's state (protocol dispatch, eval context) and only a JVM restart repairs it. A hard failure throws and prints no `✓`; fix it before continuing. `7888 Address already in use` during reset is expected and harmless.
- **Third-party library source**: read it through the REPL with `(clojure.repl/source some-fn)` or `(slurp (clojure.java.io/resource "path/to/ns.clj"))` instead of searching the filesystem for jars.

```bash
brepl --p 51234 <<'EOF'
(user/reset)
EOF
```

## The Heredoc Pattern - Default Approach

Use heredoc for brepl evaluation. It eliminates quoting issues, works for all cases, and gives one consistent pattern.

### Syntax (Stdin - Recommended)

```bash
brepl <<'EOF'
(your clojure code here)
EOF
```

This is the simplest heredoc syntax - stdin feeds directly to brepl.

### Alternative Syntax (Positional Argument)

For simple one-liners, you can use positional arguments:

```bash
brepl '(+ 1 2 3)'
```

Heredoc is preferred for anything with quotes or multiple lines.

**Note**: The `-e` flag is optional - brepl automatically treats stdin and positional arguments as code to evaluate.

**Important**: Use `<<'EOF'` (with quotes) not `<<EOF` to prevent shell variable expansion.

### Examples

**Multi-line expressions**:

```bash
brepl <<'EOF'
(require '[clojure.string :as str])
(str/join ", " ["a" "b" "c"])
EOF
```

**Code with quotes**:

```bash
brepl <<'EOF'
(println "String with 'single' and \"double\" quotes")
EOF
```

**Complex data structures**:

```bash
brepl <<'EOF'
(def config
  {:database {:host "localhost"
              :port 5432
              :name "mydb"}
   :api {:key "secret-key"
         :endpoint "https://api.example.com"}})
(println (:database config))
EOF
```

**Running tests**:

```bash
brepl <<'EOF'
(require '[clojure.test :refer [run-tests]])
(require '[myapp.core-test])
(run-tests 'myapp.core-test)
EOF
```

## Alternative: Simple Expressions

For very simple expressions, you can use direct positional arguments:

```bash
# Simple expression
brepl '(inc 1)'

# Same with heredoc (consistent approach)
brepl <<'EOF'
(inc 1)
EOF
```

**Why prefer heredoc:** No mental overhead deciding which pattern to use, no risk of quoting issues, easy to extend.

## Loading Files

To load an entire file into the REPL:

```bash
brepl -f src/myapp/core.clj
```

After loading, you can evaluate functions from that namespace using either pattern.

## Fixing Unbalanced Brackets

Use `brepl balance` to fix unbalanced brackets in Clojure files using parmezan:

```bash
# Fix file in place (default)
brepl balance src/myapp/core.clj

# Preview fix to stdout
brepl balance src/myapp/core.clj --dry-run
```

This is useful for recovering files with bracket errors.

## Common Patterns

### Reloading after editing `src/`

```bash
brepl <<'EOF'
(user/reset)
EOF
```

### Documentation lookup

```bash
brepl <<'EOF'
(require '[clojure.repl :refer [doc source]])
(doc map)
(source filter)
EOF
```

### Error inspection

```bash
brepl <<'EOF'
*e
(require '[clojure.repl :refer [pst]])
(pst)
EOF
```

## Rules

1. **Use heredoc** - Use the heredoc pattern for all brepl evaluations
2. **Quote the delimiter** - Use `<<'EOF'` not `<<EOF` to prevent shell expansion
3. **No escaping needed** - Inside heredoc, write Clojure code naturally
4. **Multi-step operations** - Combine multiple forms in one heredoc block
5. **Write correct Clojure** - Ensure proper bracket balancing and valid syntax

## Why Heredoc

**Consistency over optimization.** While simple positional arguments work for basic cases, using heredoc everywhere means:

1. **No decision fatigue** - One pattern for everything
2. **No quoting errors** - Everything between `<<'EOF'` and `EOF` is literal
3. **Easy to extend** - Add more lines without changing syntax
4. **Readable** - Clear where the code starts and ends
5. **Safe** - No shell interpretation of Clojure code

Shell quoting with Clojure is error-prone: Clojure uses both single and double quotes, nested quotes require escaping, and reader macros can confuse the shell. Heredoc eliminates all these issues.

## Resources

brepl documentation: https://github.com/licht1stein/brepl
