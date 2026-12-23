# Openstep

Openstep is an opensource self-hosted travel book application.
It is a good opensource alternative of the wellknown PolarStep app.

Openstep is made of three main parts :

- a simple django-admin backoffice to create travels, steps, users and permissions
- an API provided by Django-Rest-Framework
- an Angular frontend to display travels and step is a public web page

## Functionalities

With open step you can create several travels and write your trip adventures into steps. Each step can contain pictures, description and a location. All travel and steps are published in a public web app where everybody can read your adventures ! No need to be connected to access to the website and all the trips. Everyone can write comments on steps without being connected.
On the backoffice side, the admin can create severals users and attached them to travels. The users can only see and modify their own trips.
The public web page is fully responsive and can be used is mobile terminals.
It can be installed as an app (PWA), and readers can subscribe to a travel to receive a push notification each time a new step is published, with or without an account.

Public web app screenshots :

![Capture d’écran du 2025-06-21 13-08-20](https://github.com/user-attachments/assets/25b066c7-f17c-4bd8-9686-15b5cd71690b)
![Capture d’écran du 2025-06-21 13-08-54](https://github.com/user-attachments/assets/3b6fec04-2025-4806-aeef-435e0699f23a)
![Capture d’écran du 2025-06-21 13-09-49](https://github.com/user-attachments/assets/25fd51b8-78d1-4052-b050-3caad10684fc)

Backoffice screenshots :

![Capture d’écran du 2025-06-21 13-08-04](https://github.com/user-attachments/assets/7e58bf0a-de9b-4b47-ad40-aa53095b3f07)

## Deploy

Docker is use to deploy the application (dev or prod).
Copy and fill the .env.sample file, and create the instance settings (mounted in the containers, never put in the image):

    cp backend/openstep/openstep/settings/local.py.sample backend/openstep/openstep/settings/local.py

`local.py` holds the instance settings and secrets (e.g. push notification keys). It is not included in the Docker image: it is mounted read-only into the `backend` and `worker` containers. In production, create it on the server before the first `docker compose up`, otherwise the stack refuses to start.

Build and run the with docker :

    docker compose up --build

The stack starts these services: `db` (PostgreSQL/PostGIS), `backend` (Django), `frontend` (Angular), `redis` and `worker` (Celery worker running background tasks, such as sending push notifications).

Create a django superuser :

    docker compose run backend ./manage.py createsuperuser

That's it !

⚠️ the prod deployment has not been tested yet

## Configuration

The configure the application, please edit `backend/openstep/openstep/settings/local.py`.

### Push notifications

Visitors can subscribe to a travel from its page (*Subscribe* button) and get a push notification when a new step is published. Push notifications are disabled until a VAPID key pair is configured.

1. Generate a key pair:

        docker compose run --rm backend python manage.py generate_vapid_keys

2. Paste the two printed lines in `local.py`, with a contact for the push services (your email or your site URL):

        WEBPUSH_VAPID_PUBLIC_KEY = "..."
        WEBPUSH_VAPID_PRIVATE_KEY = "..."
        WEBPUSH_VAPID_SUBJECT = "mailto:you@example.com"

3. Restart the backend and the worker:

        docker compose restart backend worker

Keep the private key secret, and keep the same pair afterwards: changing it invalidates every existing subscription.

How it works:

- A notification is sent when a step is published (created as published, or switched from draft to published). Positional steps do not trigger one. Clicking the notification opens the step.
- Logged-in users subscribe with their account: all the devices they used while logged in receive the notifications. Anonymous visitors subscribe with their current browser only.
- Notifications are sent by the Celery `worker`, so check its logs if nothing arrives: `docker compose logs -f worker`.
- Push needs the service worker, so it only works with a production build of the frontend, served over HTTPS (or on `localhost`). In dev (`ng serve`) the button is shown but subscribing fails. On iOS, the app must be installed on the home screen (iOS 16.4+).

### Dev :

Run the tests :

     docker compose exec backend python manage.py test notification api.tests.test_travel_step
