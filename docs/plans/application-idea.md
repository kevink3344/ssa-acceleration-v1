# Single Subject Acceleration (SSA) Application 

## Overview

Single Subject Acceleration (SSA) is an acceleration opportunity available to enrolled and attending students in the Wake County Public School System (WCPSS).  K-8th-grade students who meet specific criteria in Mathematics or English Language Arts (ELA) have the opportunity to accelerate in one subject area.  Only students who are currently enrolled and attending a WCPSS school during the open nomination and testing window are eligible for consideration for SSA. Currently about 5,000-6,000 submissions are received yearly via a Google Form and saved to a Google Sheet for each school. Since this continues from year-to-year, it is best to have an application that accepts submissions all in one place. 

## Application Window

- The Spring SSA Test Request Window for Leadership Academies, Modified, Tracks 1, 2, 3, and Traditional Calendars will be available <u>**January 4, 2027 at 8:00am</u> - <u>January 22, 2027 11:59pm</u>**.
- The Spring SSA Test Request Window for Track Four Only schools will be available <u>**January 25, 2027 at 8:00am</u> - <u>February 12 2027 11:59pm</u>**.

## Requirements

- <u>**Parents**</u> submit entries via a Google Form for both Track 1,2,3 and Track 4. A Google Apps script will send the information to an API of the application (see webhook.md and webhook-log.md).
- <u>**Parents</u>** can submit separate subjects for their child (Math and English, and also submit a form for two or more different children in their household (same email address).
- <u>**SSA Staff</u>** can also lookup / sort by school or add a submission manually if needed [+ Add Submission].
- <u>**School Staff</u> (about 200)** can register and log in to view the submissions for their school. When registering a School is required. Once registered they will need to be **approved** by staff to use the application, and update submissions for their school.
- <u>**School Staff and SSA Staff</u>** can also make comments on the same record regarding the student if they have been accelerated or not. School Staff are limited to viewing only the student submissions for their school.
- <u>**System**</u> should accept all submissions, but “flag” those outside the submission window that are received from the Google Apps Script. The submission window for each form will be kept in Settings where Administrators can view.
- <u>**System**</u> should show all submissions to SSA Staff (sortable by school), but only the school registered for School Staff. There can be a Search box, School selection, and then a grid of all submissions. If clicked, a panel will slide out from the right where staff can update the individual fields for School Staff

## Sample Submission Fields (received from Google Form or added manually via “+ Add”)

- School Name (text)
- School Year (text, “2025-2026”)
- Current Grade (text, “)
- Calendar Type (text, “Track 4”)
- Student First Name (text)
- Student Last Name (text)
- Student Grade Level (text)
- Student ID (text)
- Parent Name (text)
- Email Address (text)
- Request Area (text, ie “Math”)
- Homeroom Teacher (text, “Ms. Patterson”)
- Student ID Verified (text, webhook call)
- Duplicate (text, yes if already exists in system for same School Year and Request Area).

## Additional fields for School Staff

- Qualified (Yes / No), if “yes” highlight row in pastel [green] color.
- Parent permission (Yes / No)
- Current Placement (text)
- Additional Information (long text)

## CSS Website Style

Styles should follow the /docs/css/wcpss.css file

## Technology

The application will use various technologies, including Google Apps Script POST for the initial submission, a second webhook POST for Student ID validation (and receiving a RESPONSE) and full Swagger UI. Primary interface for staff will be a Node/React application. Auth can be done via JWT, Reports and charts can be done with Recharts. All submissions and settings will be stored in a Azure SQL Server database. Hosting will be a Azure Web App.

## School List JSON link

https://services2.arcgis.com/oqISN6Dt6ax5xklN/arcgis/rest/services/wcpss_location_details_opendata_public/FeatureServer/0/query?outFields=*&where=1%3D1&f=geojson

Use the "Name" value for school names.