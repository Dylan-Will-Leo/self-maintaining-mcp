# The README's demo GIF. Run it with `npm run demo:record`, which sets up a fresh demo folder and
# sets DEMO_SERVER and DEMO_BIN. factory needs a model: see plans/PIPELINE/DEMO.md.

Output docs/demo.gif

Set Shell "bash"
Set FontSize 16
Set Width 1280
Set Height 760
Set Padding 24
Set Framerate 12
Set TypingSpeed 45ms
Set Theme "Catppuccin Mocha"
Set WaitTimeout 300s

Hide
Type 'cd "$DEMO_SERVER" && alias self-maintaining-mcp="node $DEMO_BIN" && export PS1="❯ " && clear'
Enter
Show

Type "self-maintaining-mcp"
Sleep 400ms
Enter
Sleep 2.5s

# The API changed: what breaks in the server.
Type "spec"
Sleep 300ms
Enter
Wait+Line /^❯\s*$/
Sleep 3s

# How agents use the server: what to fix, without a model.
Type "adapt --rules-only"
Sleep 300ms
Enter
Wait+Line /^❯\s*$/
Sleep 3.5s

# The agents fix both reports' findings on a local branch.
Type "factory --report latest --dry-run --max-cost 1"
Sleep 300ms
Enter
Wait+Line /^❯\s*$/
Sleep 5s

Type "/exit"
Enter
Sleep 500ms
