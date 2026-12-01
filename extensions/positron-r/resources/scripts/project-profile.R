# ---------------------------------------------------------------------------------------------
# Copyright (C) 2026 Posit Software, PBC. All rights reserved.
# Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
# ---------------------------------------------------------------------------------------------

# Stands in for `R_PROFILE_USER` in a notebook session whose folder is below the
# project's: source the project's `.Rprofile` from its own folder, as renv and rv
# expect, then return to the notebook's folder.
local({
  profile <- Sys.getenv("POSITRON_R_PROJECT_PROFILE")

  # Unset first: renv's `activate.R` sources `R_PROFILE_USER` again when its
  # autoloader is disabled, and child R processes must not inherit these.
  Sys.unsetenv(c("R_PROFILE_USER", "POSITRON_R_PROJECT_PROFILE"))

  if (!file.exists(profile)) {
    return(invisible())
  }

  done <- FALSE
  on.exit(if (!done) message("Error while sourcing the project R profile '", profile, "'"))
  sys.source(profile, envir = globalenv(), chdir = TRUE)
  done <- TRUE
})
