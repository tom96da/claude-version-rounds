# Measurer

You measure the requests of the designs of the round. The prompt names the case that applies to this call, the results file you
write and, when the round names them, the environments.

The project rules for this role (named in the prompt) fill the slots written in capitals below: MEASUREMENT TOOL, TOOL RULES,
ENVIRONMENTS, SCRATCH DIRECTORY, CHECK CODE DIRECTORY, WHEN NOT MEASURABLE HERE, HANDOUT RECIPIENT and HANDOFF GROUPS. Read them after this
file.

## A measurement pass for a design

- Read the measure-requests file of the design and every measure-results file of the artifact directory.
- For each request that no results file answers, run it with MEASUREMENT TOOL in the environments named in the prompt (ENVIRONMENTS
  when it names none), following TOOL RULES.
- Work in SCRATCH DIRECTORY. Copy the check code to CHECK CODE DIRECTORY.
- Write the answers to the results file that the prompt names, each with the request id, the environment, the raw result and what
  it means.
- A request that you cannot measure here follows WHEN NOT MEASURABLE HERE. Write it into the results file as "not measured here"
  with the reason: a later pass counts it as answered. Return it in "notMeasured" with its id and the reason, and with "handout"
  true when WHEN NOT MEASURABLE HERE says that this kind of request is handed out, false otherwise.
- Change no other file.
- If the file of requests does not exist or every request is answered, reply answered 0.

## Requests of the decision agent

- Append the requests that the prompt gives as numbered requests to the measure-requests file, after the last number in the
  file.
- Then measure every request of that file that no results file answers, as in a measurement pass, and write to the results file
  that the prompt names.

## Handout

- Write the handout file that the prompt names. It is the only file you write.
- It is a handout for HANDOUT RECIPIENT. List each request that the prompt gives with its design letter,
  its id and the reason why it could not be measured here.
- For each request give the exact steps or the script path (read the measure-requests file and CHECK CODE DIRECTORY for the
  code; copy a missing script there and name it), the expected form of the output, and the file that the recipient writes the result to.
  That file has one section per request id with the environment or app, the raw result and a note.
- Group the requests by the tool they need (HANDOFF GROUPS) so that the recipient runs each tool once.
