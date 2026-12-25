// One module per feature. English is the reference; Spanish must match its shape.
import common from './common'
import shell from './shell'
import enums from './enums'
import projects from './projects'
import site from './site'
import workspace from './workspace'
import photos from './photos'
import model from './model'
import viewer from './viewer'
import climate from './climate'
import simulation from './simulation'
import proposal from './proposal'
import report from './report'
import catalog from './catalog'
import calibration from './calibration'
import usage from './usage'
import settings from './settings'
import share from './share'
import visit from './visit'
import air from './air'
import type en from '../en'

const es: typeof en = { common, shell, enums, projects, workspace, site, photos, model, viewer, climate, simulation, proposal, report, catalog, calibration, usage, settings, share, visit, air }

export default es
