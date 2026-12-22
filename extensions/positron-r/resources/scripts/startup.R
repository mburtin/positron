# ---------------------------------------------------------------------------------------------
# Copyright (C) 2023 Posit Software, PBC. All rights reserved.
# Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
# ---------------------------------------------------------------------------------------------

# Tell cli that Positron's console supports 24-bit (true) color.
# Requires cli >=3.6.1.9000 (https://github.com/r-lib/cli/pull/625)
options(cli.default_num_colors = 256L^3)

# Tell cli that Positron's console supports dynamic updates
# TODO: This would be better as `cli.default_dynamic`, but that doesn't exist
# yet.
options(cli.dynamic = TRUE)

# Tell cli what kind of hyperlinks are supported in the Positron console.
# TODO: These would be better as `cli.default_*`, but those don't exist yet.
options(cli.hyperlink = TRUE)
options(cli.hyperlink_run = TRUE)
options(cli.hyperlink_help = TRUE)
options(cli.hyperlink_vignette = TRUE)

# R has already read .Renviron, but Ark sources the user and site profiles
# AFTER this script. Leave the project profile wrapper's variables intact
# until that wrapper runs. If an explicit profile selected elsewhere takes
# precedence (for example R_PROFILE_USER set in .Renviron), do not leak the
# unused fallback variables into child processes.
local({
  wrapper <- Sys.getenv("POSITRON_R_PROJECT_PROFILE_SCRIPT")
  if (!nzchar(wrapper) || !identical(Sys.getenv("R_PROFILE_USER"), wrapper)) {
    environ <- Sys.getenv("POSITRON_R_PROJECT_ENVIRON")
    if (nzchar(environ) && identical(Sys.getenv("R_ENVIRON_USER"), environ)) {
      Sys.unsetenv("R_ENVIRON_USER")
    }
    Sys.unsetenv(c("POSITRON_R_PROJECT_ENVIRON", "POSITRON_R_PROJECT_PROFILE",
                   "POSITRON_R_PROJECT_PROFILE_SCRIPT"))
  }
})
