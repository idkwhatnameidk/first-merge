# first-merge

Find open issues in projects that actually merge pull requests from outsiders.

Many "good first issue" labels sit in projects that rarely accept outside work.
`first-merge` checks each project's recently closed pull requests and ranks it by
how many outside PRs were merged, how often, and how quickly.

Needs Node.js 18 or newer. There is nothing to install.

## Find issues

```
node first-merge.mjs find python
node first-merge.mjs find javascript --label "help wanted" --stars 200
```

It skips issues that are assigned or already have a linked PR, and projects
without a common OSI-approved license.

## Track progress

```
node first-merge.mjs status <github-username>
```

Shows progress towards the 100 merged PRs route of
[Claude for Open Source](https://claude.com/contact-sales/claude-for-oss).
It is an unofficial guide and does not check every rule.

## Rate limits

GitHub allows 60 anonymous requests an hour, and one `find` can use about 40.
Set `GITHUB_TOKEN` for a higher limit.

## Tests

```
node --test
```

## License

MIT
